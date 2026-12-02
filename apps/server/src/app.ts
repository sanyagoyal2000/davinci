import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { z } from 'zod';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  MODES,
  buildDecisionResponse,
  evaluate,
  headline,
  nextStep,
  type Mode,
} from '@davinci/engine';
import { createProvider, type LlmProvider } from '@davinci/llm';
import type { Config } from './config.js';
import { openDb, type Db } from './db/client.js';
import { seed } from './db/seed.js';
import * as t from './db/schema.js';
import { desc, eq } from 'drizzle-orm';
import {
  HttpError,
  approveProposal,
  askExpert,
  currentRelease,
  getBrand,
  getProducts,
  getScenario,
  getScenarios,
  getShopperContext,
  getSources,
  holdProposal,
  listAudit,
  getJourneyRequirements,
  setJourneyRequirements,
  recordHandoff,
  listProposals,
  listReleases,
  pendingChanges,
  previewProposal,
  publish,
  revokeProposal,
  setShopperContext,
  snapshot,
} from './services/knowledge.js';
import { ShopperContextInput, ToolInputError, cardDetail, runTool } from './services/decision.js';
import { buildMcpServer } from './mcp/server.js';
import { listMcpLogs } from './mcp/log.js';
import { ResearchClient } from './mcp/client.js';
import { openSse } from './http/sse.js';
import { buildImpact } from './services/impact.js';
import { buildAgentView } from './services/agentView.js';
import { SAMPLE_REQUESTS } from './db/seed.js';
import { PAP_CONDITIONS, discoveryDocument, injectFault, runDiscoveryTest } from './pap/discovery.js';
import { runAgent } from './agents/runner.js';
import { hostTurn } from './agents/host.js';
import { applyGuardrails, draftProposals } from './agents/drafting.js';
import { BENCHMARK_LABEL, getBenchmark, listBenchmarks, startBenchmark } from './agents/benchmark.js';

export interface AppContext {
  db: Db;
  config: Config;
  provider: LlmProvider | null;
}

const ModeSchema = z.enum(['basic', 'enriched', 'service']);
const LLM_LIMIT = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data ?? {});
  if (!r.success) throw new HttpError(400, r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  return r.data;
}

export async function buildApp(config: Config, opts: { db?: Db; provider?: LlmProvider | null; logger?: boolean } = {}): Promise<FastifyInstance & { ctx: AppContext }> {
  const db = opts.db ?? openDb(config.databasePath);
  const provider = opts.provider !== undefined ? opts.provider : createProvider(config.llm);
  const app = Fastify({
    logger: opts.logger === false ? false : { level: process.env.LOG_LEVEL ?? 'info', redact: ['req.headers.authorization', 'req.headers["x-api-key"]'] },
    bodyLimit: 256 * 1024,
  }) as unknown as FastifyInstance & { ctx: AppContext; corsOrigins: string[] };
  app.ctx = { db, config, provider };
  app.corsOrigins = config.corsOrigins;
  const mcpUrlFn = () => {
    const addr = app.server.address();
    const port = addr && typeof addr === 'object' ? addr.port : config.port;
    return `http://127.0.0.1:${port}/mcp`;
  };
  let busy = 0;

  await app.register(cors, {
    origin: (origin, cb) => cb(null, !origin || config.corsOrigins.includes(origin)),
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    exposedHeaders: ['mcp-session-id'],
  });
  await app.register(rateLimit, { global: false });

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message });
    if (err instanceof ToolInputError) return reply.status(400).send({ error: err.message });
    if (err.statusCode && err.statusCode < 500) return reply.status(err.statusCode).send({ error: err.message });
    app.log.error(err);
    return reply.status(500).send({ error: 'Internal error' });
  });

  const llmInfo = () => ({ mock: !provider, provider: provider?.id ?? 'mock', model: provider?.model ?? 'scripted' });

  // ---------- State ----------
  app.get('/api/health', async () => ({ ok: true }));

  app.get('/api/state', async () => {
    const rel = currentRelease(db);
    return {
      brand: getBrand(db),
      category: db.select().from(t.categories).get(),
      release: { version: rel.version, created_at: rel.created_at, note: rel.note, published_count: rel.published_proposal_ids.length },
      pending_changes: pendingChanges(db).map((p) => ({ id: p.id, title: p.title })),
      shopper_context: getShopperContext(db),
      llm: llmInfo(),
      public_base_url: config.publicBaseUrl,
      mcp_url: `${config.publicBaseUrl}/mcp`,
      sample_data: true,
    };
  });

  app.get('/api/scenarios', async () => getScenarios(db).map(({ shopper: _s, ...s }) => s));
  app.get('/api/products', async () => getProducts(db));

  app.put('/api/shopper-context', async (req) => setShopperContext(db, parse(ShopperContextInput, req.body)));

  // Engine direct (UI previews). Same engine and release as the MCP tools.
  app.post('/api/evaluate', async (req) => {
    const body = parse(z.object({ scenario_id: z.string(), mode: ModeSchema, shopper_context: ShopperContextInput.optional() }).strict(), req.body);
    const scenario = getScenario(db, body.scenario_id);
    if (!scenario) throw new HttpError(404, 'Unknown scenario');
    const ctx = body.shopper_context ?? getShopperContext(db);
    const products = getProducts(db);
    const candidates = scenario.candidate_product_ids.map((id) => products.find((p) => p.id === id)!);
    const k = snapshot(db);
    const brand = getBrand(db);
    const framing = { brand, positive: scenario.eligibility === 'positive' };
    const byMode = MODES.map((m) => {
      const evals = evaluate({ products: candidates, requirements: scenario.requirements, mode: m, context: m === 'service' ? ctx : {}, knowledge: k });
      return { mode: m, evals };
    });
    const cur = byMode.find((x) => x.mode === body.mode)!;
    const top = cur.evals[0];
    let response: unknown;
    if (body.mode === 'service') {
      response = runTool(db, 'evaluate_product_requirements', { scenario_id: scenario.id, ...(Object.keys(ctx).length ? { shopper_context: ctx } : {}) }).structured;
    } else {
      response = {
        source: body.mode === 'basic' ? 'basic product feed' : `enriched product feed · release v${k.version}`,
        products: candidates.map((p) => ({
          id: p.id,
          title: p.name,
          price_gbp: p.price_gbp,
          attributes: Object.fromEntries(Object.entries(p.attributes_basic).filter(([key]) => key !== 'colour')),
          ...(body.mode === 'enriched' ? { garment_measurements: p.garment_measurements, published_knowledge: k.items.filter((i) => i.product_id === p.id).map((i) => i.statement) } : {}),
        })),
        note: 'No clarification or structured evaluation available in this mode; no brand tool is called',
      };
    }
    return {
      scenario: { id: scenario.id, label: scenario.label, need_text: scenario.need_text, eligibility: scenario.eligibility, requirements: scenario.requirements },
      mode: body.mode,
      shopper_context: body.mode === 'service' ? ctx : {},
      release: k.version,
      headline: headline(cur.evals, framing),
      next_step: nextStep(top, body.mode),
      top: { id: top.product.id, name: top.product.name, price_gbp: top.product.price_gbp, status: top.status, size: top.size ?? null, results: top.results },
      candidates: cur.evals.map((e) => ({ id: e.product.id, name: e.product.name, status: e.status, size: e.size ?? null })),
      response,
      contract: buildDecisionResponse(cur.evals, { ...framing, knowledge: k, mode: body.mode }),
      modes: byMode.map(({ mode, evals }) => ({ mode, status: evals[0].status, unknown: evals[0].results.filter((r) => r.status === 'unknown').length })),
    };
  });

  // Engine-only check across modes (the portal's "local evaluation" table; no agent involved).
  app.get('/api/engine-check', async () => {
    const k = snapshot(db);
    const products = getProducts(db);
    const ctxFor = (s: ReturnType<typeof getScenarios>[number]) => ({ chest_measurement_cm: s.shopper.chest_cm, preferred_fit: s.shopper.preferred_fit });
    return {
      release: k.version,
      note: 'All modes use the same supplied shopper context; computed by the engine, no agent and no forced lift.',
      rows: getScenarios(db).map((s) => ({
        scenario_id: s.id,
        label: s.label,
        positive: s.eligibility === 'positive',
        by_mode: MODES.map((m) => {
          const evals = evaluate({ products: s.candidate_product_ids.map((id) => products.find((p) => p.id === id)!), requirements: s.requirements, mode: m, context: ctxFor(s), knowledge: k });
          return { mode: m, status: evals[0].status };
        }),
      })),
    };
  });

  // ---------- Knowledge workflow ----------
  app.get('/api/sources', async (req) => getSources(db, (req.query as { product_id?: string }).product_id));

  app.get('/api/proposals', async () => listProposals(db));
  app.post('/api/proposals', async (req) => {
    const body = parse(
      z.object({
        product_id: z.string(),
        kind: z.enum(['guidance', 'limitation', 'claim']),
        requirement_key: z.string().max(64),
        title: z.string().min(3).max(120),
        statement: z.string().min(3).max(500),
        rule: z.record(z.string(), z.unknown()).nullable(),
        evidence: z.array(z.object({ source_id: z.string(), quote: z.string().min(1).max(500) })).min(1).max(10),
      }).strict(),
      req.body,
    );
    const g = applyGuardrails([body], getSources(db, body.product_id));
    if (g.rejected.length) throw new HttpError(422, g.rejected[0].reason);
    const a = g.accepted[0];
    const id = `kp-human-${Date.now().toString(36)}`;
    db.insert(t.proposals).values({ ...a, id, product_id: body.product_id, status: 'pending', created_by: 'human', expert_requested: false, created_at: new Date().toISOString() }).run();
    return listProposals(db).find((p) => p.id === id);
  });
  const Id = z.object({ id: z.string().max(64) });
  app.get('/api/proposals/:id/preview', async (req) => previewProposal(db, parse(Id, req.params).id));
  app.post('/api/proposals/:id/approve', async (req) => approveProposal(db, parse(Id, req.params).id));
  app.post('/api/proposals/:id/hold', async (req) => holdProposal(db, parse(Id, req.params).id));
  app.post('/api/proposals/:id/revoke', async (req) => revokeProposal(db, parse(Id, req.params).id));
  app.post('/api/proposals/:id/ask-expert', async (req) => askExpert(db, parse(Id, req.params).id));

  app.post('/api/sources/draft-proposals', LLM_LIMIT, async (req) => {
    const body = parse(z.object({ product_id: z.string(), source_ids: z.array(z.string()).min(1).max(10) }).strict(), req.body);
    try {
      return await draftProposals(db, provider, body.product_id, body.source_ids);
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(422, e instanceof Error ? e.message : String(e));
    }
  });

  app.post('/api/releases/publish', async (req) => publish(db, parse(z.object({ note: z.string().max(200).optional() }).strict(), req.body ?? {}).note));
  app.get('/api/releases', async () => listReleases(db));
  app.get('/api/audit', async () => listAudit(db));

  // ---------- Logs and derived backlog ----------
  app.get('/api/mcp-logs', async (req) => listMcpLogs(db, Math.min(Number((req.query as { limit?: string }).limit ?? 100), 500)));

  app.get('/api/unanswered', async () => {
    const counts = new Map<string, { count: number; last_seen: string; channels: Set<string> }>();
    const bump = (fact: string, at: string, channel: string) => {
      const c = counts.get(fact) ?? { count: 0, last_seen: at, channels: new Set<string>() };
      c.count++;
      if (at > c.last_seen) c.last_seen = at;
      c.channels.add(channel);
      counts.set(fact, c);
    };
    for (const l of listMcpLogs(db, 500)) for (const f of l.unknown_product_facts ?? []) bump(f, l.at, l.channel);
    for (const r of db.select().from(t.agentRuns).orderBy(desc(t.agentRuns.started_at)).limit(200).all()) {
      for (const e of r.trace as { kind: string; structured?: { unknown_product_facts?: string[] } }[]) {
        if (e.kind === 'tool_result') for (const f of e.structured?.unknown_product_facts ?? []) bump(f, r.started_at, 'agent run');
      }
    }
    const pending = listProposals(db).filter((p) => !p.published && p.status !== 'held');
    const labelToKey: Record<string, string> = Object.fromEntries(getScenarios(db).flatMap((s) => s.requirements.map((r) => [r.label, r.key])));
    // Seeded sample history (labelled as such in the UI) so unanswered questions have a realistic count at start.
    for (const fact of Object.keys(SAMPLE_REQUESTS)) if (!counts.has(fact)) counts.set(fact, { count: 0, last_seen: '', channels: new Set<string>() });
    const publishedKeys = new Set(listProposals(db).filter((p) => p.published).map((p) => `${p.requirement_key}`));
    return {
      sample_note: 'Sample request counts are fictional seed history; session counts come from this demo.',
      questions: [...counts.entries()]
        .filter(([fact]) => !publishedKeys.has(labelToKey[fact] ?? '__'))
        .map(([fact, c]) => {
          const key = labelToKey[fact];
          const prop = key && pending.find((p) => p.requirement_key === key);
          return { fact, requirement_key: key ?? null, count: c.count, sample_count: SAMPLE_REQUESTS[fact] ?? 0, last_seen: c.last_seen, channels: [...c.channels], status: prop ? `proposal “${prop.title}” awaiting ${prop.status === 'approved' ? 'publish' : 'review'}` : 'needs product evidence' };
        })
        .sort((a, b) => b.count - a.count),
      always: [{ fact: 'Stock and delivery at retailers', status: 'seller data not connected' }],
    };
  });

  // ---------- Agent runs (SSE) ----------
  app.post('/api/agent-runs', LLM_LIMIT, async (req, reply) => {
    const body = parse(z.object({ scenario_id: z.string(), mode: ModeSchema }).strict(), req.body);
    if (!getScenario(db, body.scenario_id)) throw new HttpError(404, 'Unknown scenario');
    const sse = openSse(req, reply);
    busy++;
    try {
      const res = await runAgent({ db, mcpUrl: mcpUrlFn(), provider, scenarioId: body.scenario_id, mode: body.mode as Mode, emit: (e) => sse.send('trace', e) });
      sse.send('done', { id: res.id, grades: res.grades });
    } catch (e) {
      sse.send('error', { message: e instanceof Error ? e.message : String(e) });
    } finally {
      busy--;
      sse.end();
    }
  });
  app.get('/api/agent-runs', async () =>
    db.select({ id: t.agentRuns.id, mode: t.agentRuns.mode, scenario_id: t.agentRuns.scenario_id, model: t.agentRuns.model, release_version: t.agentRuns.release_version, started_at: t.agentRuns.started_at, grades: t.agentRuns.grades, benchmark_id: t.agentRuns.benchmark_id })
      .from(t.agentRuns).orderBy(desc(t.agentRuns.started_at)).limit(50).all(),
  );
  app.get('/api/agent-runs/:id', async (req) => {
    const run = db.select().from(t.agentRuns).where(eq(t.agentRuns.id, parse(Id, req.params).id)).get();
    if (!run) throw new HttpError(404, 'Unknown run');
    return run;
  });

  // ---------- Benchmarks ----------
  app.post('/api/benchmarks', LLM_LIMIT, async (req) => {
    const body = parse(z.object({ n: z.number().int().min(1).max(10).default(3), modes: z.array(ModeSchema).min(1).optional(), scenario_ids: z.array(z.string()).optional() }).strict(), req.body ?? {});
    if (listBenchmarks(db).some((b) => b.status === 'running')) throw new HttpError(409, 'A benchmark is already running');
    busy++;
    const { done, ...started } = startBenchmark({ db, mcpUrl: mcpUrlFn(), provider, n: body.n, modes: body.modes as Mode[] | undefined, scenarioIds: body.scenario_ids, onDone: () => busy-- });
    // Serverless platforms may freeze work after the response, so finish the run first there.
    if (process.env.VERCEL) await done;
    return started;
  });
  app.get('/api/benchmarks', async () => ({ label: BENCHMARK_LABEL, runs: listBenchmarks(db) }));
  app.get('/api/benchmarks/latest', async () => {
    const all = listBenchmarks(db);
    const latestPerRelease = new Map<number, (typeof all)[number]>();
    for (const b of all) if (b.status === 'complete' && !latestPerRelease.has(b.release_version)) latestPerRelease.set(b.release_version, b);
    return { label: BENCHMARK_LABEL, latest: all[0] ?? null, by_release: [...latestPerRelease.values()].sort((a, b) => a.release_version - b.release_version) };
  });
  app.get('/api/benchmarks/:id', async (req) => {
    const b = getBenchmark(db, parse(Id, req.params).id);
    if (!b) throw new HttpError(404, 'Unknown benchmark');
    return b;
  });

  // ---------- Host chat (Shopper in AI assistant) ----------
  app.post('/api/host/chat', LLM_LIMIT, async (req) => {
    const body = parse(
      z.object({
        history: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().max(4000) })).max(30),
        message: z.string().min(1).max(2000),
        request: z
          .object({
            requirements: z.array(z.object({ key: z.string().max(64), value: z.union([z.string().max(64), z.number()]).optional(), label: z.string().max(120) })).max(12),
            shopper_context: ShopperContextInput.or(z.object({}).passthrough()).default({}),
            scenario_id: z.string().optional(),
          })
          .nullable()
          .optional(),
      }).strict(),
      req.body,
    );
    const out = await hostTurn(provider, mcpUrlFn(), body as Parameters<typeof hostTurn>[2]);
    // Shopper-facing payload: tool errors stay internal (they are in the MCP log).
    return { ...out, tools: out.tools.map(({ error: _e, ...t }) => t) };
  });

  // The web decision card calls tools through a real MCP client (like an MCP Apps host bridge).
  app.post('/api/mcp/call', async (req) => {
    const body = parse(z.object({ tool: z.string().max(64), args: z.record(z.string(), z.unknown()).default({}) }).strict(), req.body);
    const client = await ResearchClient.connect(mcpUrlFn(), 'shopper-card', 'web-decision-card');
    try {
      const out = await client.call(body.tool, body.args);
      return { ok: out.ok, structured: out.result?.structuredContent ?? null, text: out.result?.content.find((c) => c.type === 'text')?.text ?? null, detail: out.result?._meta?.['davinci/detail'] ?? null, error: out.error ?? null };
    } finally {
      await client.close().catch(() => {});
    }
  });

  // ---------- Journey state shared by the Shopper and Agent views ----------
  const ReqList = z.array(z.object({ key: z.string().max(64), value: z.union([z.string().max(64), z.number()]).optional(), label: z.string().max(120) }).strict()).max(12);
  app.get('/api/journey', async (req) => {
    const id = parse(z.object({ scenario_id: z.string() }), req.query).scenario_id;
    const j = getJourneyRequirements(db, id);
    return { scenario_id: id, requirements: j.requirements, changed: j.changed, shopper_context: getShopperContext(db) };
  });
  app.put('/api/journey', async (req) => {
    const body = parse(z.object({ scenario_id: z.string(), requirements: ReqList.optional(), shopper_context: ShopperContextInput.optional() }).strict(), req.body);
    getJourneyRequirements(db, body.scenario_id); // 404 for unknown scenarios
    if (body.requirements) setJourneyRequirements(db, body.scenario_id, body.requirements);
    if (body.shopper_context) setShopperContext(db, body.shopper_context);
    const j = getJourneyRequirements(db, body.scenario_id);
    return { scenario_id: body.scenario_id, requirements: j.requirements, changed: j.changed, shopper_context: getShopperContext(db) };
  });

  // ---------- Agent view: real MCP calls, scripted orchestration ----------
  app.get('/api/agent-view', async (req) => buildAgentView(db, mcpUrlFn(), parse(z.object({ scenario_id: z.string() }), req.query).scenario_id));

  // ---------- Demo purchase handoff (recorded; no order is placed) ----------
  app.post('/api/handoffs', async (req) => {
    const body = parse(z.object({ seller: z.string().max(80), product_id: z.string().max(32).nullable(), size: z.string().max(8).nullable() }).strict(), req.body);
    return { count: recordHandoff(db, body).length };
  });

  // ---------- Business impact (local, fictional; counts only) ----------
  app.get('/api/impact', async (req) => buildImpact(db, parse(z.object({ scenario_id: z.string().default('s1') }), req.query).scenario_id));

  // ---------- PAP lab ----------
  app.get('/.well-known/poppy.json', async (_req, reply) => {
    reply.header('cache-control', 'public, max-age=300');
    return discoveryDocument(getBrand(db), config);
  });
  app.get('/api/pap/document', async (req) => {
    const condition = parse(z.object({ condition: z.enum(PAP_CONDITIONS).default('valid') }), req.query).condition;
    const doc = discoveryDocument(getBrand(db), config);
    return { url: `${config.publicBaseUrl}/.well-known/poppy.json`, document: condition === 'valid' || condition === 'blocked' ? doc : injectFault(doc, condition), injected: !['valid', 'blocked'].includes(condition) };
  });
  app.post('/api/pap/test', async (req, reply) => {
    const body = parse(z.object({ condition: z.enum(PAP_CONDITIONS), scenario_id: z.string().default('s1') }).strict(), req.body);
    const sse = openSse(req, reply);
    try {
      const r = await runDiscoveryTest({ config, condition: body.condition, scenarioId: body.scenario_id, shopperContext: getShopperContext(db) as Record<string, unknown>, emit: (e) => sse.send('trace', e) });
      sse.send('done', r);
    } catch (e) {
      sse.send('error', { message: e instanceof Error ? e.message : String(e) });
    } finally {
      sse.end();
    }
  });

  // ---------- Reset ----------
  app.post('/api/demo/reset', async () => {
    if (busy > 0) throw new HttpError(409, 'Wait for running agent jobs to finish before resetting.');
    seed(db);
    return { ok: true, release: currentRelease(db).version };
  });

  // ---------- MCP (Streamable HTTP, stateless) ----------
  app.post('/mcp', async (req, reply) => {
    const channel = String(req.headers['x-davinci-channel'] ?? 'external').slice(0, 32);
    const server = buildMcpServer(db, channel);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    reply.raw.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    reply.hijack();
    await transport.handleRequest(req.raw, reply.raw, req.body);
  });
  const notAllowed = async (_req: unknown, reply: FastifyReply) =>
    reply.status(405).header('allow', 'POST').send({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed: this server is stateless; use POST.' }, id: null });
  app.get('/mcp', notAllowed);
  app.delete('/mcp', notAllowed);

  // ---------- Web app (production build) ----------
  if (existsSync(config.webDist)) {
    await app.register(fastifyStatic, { root: config.webDist, prefix: '/', wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api') && !req.url.startsWith('/mcp') && !req.url.startsWith('/.well-known')) return reply.sendFile('index.html');
      return reply.status(404).send({ error: 'Not found' });
    });
  }

  return app;
}
