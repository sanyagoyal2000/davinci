import { randomUUID } from 'node:crypto';
import {
  evaluate,
  grade,
  type AgentFinal,
  type DecisionResponse,
  type Grades,
  type KnowledgeSnapshot,
  type Mode,
  type Product,
  type ProductStatus,
  type ShopperContext,
  type ToolCallRecord,
} from '@davinci/engine';
import type { ChatMessage, ChatTool, LlmProvider } from '@davinci/llm';
import type { Db } from '../db/client.js';
import * as t from '../db/schema.js';
import { ResearchClient } from '../mcp/client.js';
import { getProducts, getScenario, snapshot } from '../services/knowledge.js';
import { simulateShopper, type HiddenShopper } from './shopper.js';

export type TraceEvent =
  | { kind: 'run'; run_id: string; mode: Mode; scenario_id: string; need_text: string; model: string; release: number; mock: boolean }
  | { kind: 'context'; text: string; feed?: unknown }
  | { kind: 'agent'; text: string }
  | { kind: 'tool_call'; tool: string; args: unknown }
  | { kind: 'tool_result'; tool: string; ok: boolean; structured?: DecisionResponse; error?: string; latency_ms: number }
  | { kind: 'shopper'; text: string; disclosed: ShopperContext; note?: string }
  | { kind: 'final'; final: AgentFinal }
  | { kind: 'grades'; grades: Grades; truth: { product_id: string; status: ProductStatus; size: string | null; context: ShopperContext } }
  | { kind: 'error'; message: string };

export interface AgentRunResult {
  id: string;
  mode: Mode;
  scenario_id: string;
  model: string;
  release_version: number;
  final: AgentFinal | null;
  grades: Grades;
  trace: TraceEvent[];
}

const STATUS_ENUM = ['verified_match', 'needs_clarification', 'unverified', 'not_suitable'];
const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: 'null' }] });

/** Every agent turn that is not a tool call must be this JSON (structured output). */
export const AGENT_TURN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'message', 'recommendation'],
  properties: {
    kind: { type: 'string', enum: ['ask_shopper', 'final'] },
    message: { type: 'string', description: 'What you say to the shopper' },
    recommendation: {
      type: 'object',
      additionalProperties: false,
      required: ['product_id', 'size', 'status', 'unknowns', 'limitations'],
      properties: {
        product_id: nullable({ type: 'string' }),
        size: nullable({ type: 'string' }),
        status: nullable({ type: 'string', enum: STATUS_ENUM }),
        unknowns: { type: 'array', items: { type: 'string' } },
        limitations: { type: 'array', items: { type: 'string' } },
      },
    },
  },
} as const;

interface AgentTurn {
  kind: 'ask_shopper' | 'final';
  message: string;
  recommendation: Omit<AgentFinal, 'message'>;
}

function basicFeed(products: Product[]) {
  return products.map((p) => {
    const { colour: _c, ...attrs } = p.attributes_basic;
    return { id: p.id, title: p.name, price_gbp: p.price_gbp, attributes: attrs };
  });
}

function enrichedFeed(products: Product[], k: KnowledgeSnapshot) {
  return products.map((p) => ({
    ...basicFeed([p])[0],
    garment_measurements: p.garment_measurements,
    published_brand_knowledge: k.items.filter((i) => i.product_id === p.id).map((i) => ({ requirement: i.requirement_key, kind: i.kind, statement: i.statement, rule: i.rule })),
    knowledge_version: `v${k.version}`,
  }));
}

const SYSTEM_COMMON = `You are a personal shopping agent working for one shopper. Rules:
- Use only the information you are given. Never invent product facts, sizes or availability.
- Unknown is not the same as unsuitable. Report what is verified, what is unknown, and what you still need from the shopper.
- Status vocabulary: verified_match (every requirement verified), needs_clarification (verified except for a shopper detail), unverified (some requirement cannot be verified), not_suitable (a requirement is not met).
- When you answer, reply ONLY with the JSON object required by the output schema. recommendation.product_id is the product you recommend or are reporting on (null if none). unknowns lists product facts that remain unknown.`;

function systemPrompt(mode: Mode, feed: unknown): string {
  if (mode === 'service') {
    return `${SYSTEM_COMMON}
- You can call the brand's public research tools. Call them before answering; do not rely on your own knowledge of products.
- If a tool result lists missing_user_inputs, ask the shopper for them (kind "ask_shopper", one short question), then call evaluate_product_requirements again with shopper_context.
- Your final recommendation must copy product_id, size, status and unknown_product_facts exactly from the latest tool result's top candidate. Do not upgrade a status.
- kind "final" ends the conversation.`;
  }
  return `${SYSTEM_COMMON}
- You have no tools and cannot ask follow-up questions in this mode: answer once with kind "final".
- Product feed for this brand (${mode === 'basic' ? 'basic product feed' : 'enriched product feed with published brand knowledge'}):
${JSON.stringify(feed, null, 2)}`;
}

function toFinal(turn: AgentTurn): AgentFinal {
  const r = turn.recommendation;
  return {
    product_id: r.product_id ?? null,
    size: r.size ?? null,
    status: (r.status as ProductStatus | null) ?? null,
    unknowns: r.unknowns ?? [],
    limitations: r.limitations ?? [],
    message: turn.message,
  };
}

export async function runAgent(opts: {
  db: Db;
  mcpUrl: string;
  provider: LlmProvider | null;
  scenarioId: string;
  mode: Mode;
  benchmarkId?: string;
  emit?: (e: TraceEvent) => void;
}): Promise<AgentRunResult> {
  const { db, provider, mode } = opts;
  const scenario = getScenario(db, opts.scenarioId);
  if (!scenario) throw new Error(`Unknown scenario ${opts.scenarioId}`);
  const knowledge = snapshot(db);
  const all = getProducts(db);
  const candidates = scenario.candidate_product_ids.map((id) => all.find((p) => p.id === id)!);
  const hidden: HiddenShopper = { chest_cm: scenario.shopper.chest_cm, preferred_fit: scenario.shopper.preferred_fit, persona: scenario.shopper.persona, need_text: scenario.need_text };
  const id = randomUUID();
  const model = provider ? `${provider.id}:${provider.model}` : 'mock:scripted-agent';
  const trace: TraceEvent[] = [];
  const emit = (e: TraceEvent) => {
    trace.push(e);
    opts.emit?.(e);
  };
  const toolCalls: ToolCallRecord[] = [];
  const disclosed: ShopperContext = {};
  let chestDisclosedAt: number | null = null;
  let final: AgentFinal | null = null;
  let client: ResearchClient | null = null;

  emit({ kind: 'run', run_id: id, mode, scenario_id: scenario.id, need_text: scenario.need_text, model, release: knowledge.version, mock: !provider });

  const callTool = async (tool: string, args: unknown) => {
    emit({ kind: 'tool_call', tool, args });
    const out = await client!.call(tool, args);
    const structured = out.result?.structuredContent as DecisionResponse | undefined;
    toolCalls.push({ tool, args, valid: out.ok, error: out.error?.message, result: structured, at: trace.length });
    emit({ kind: 'tool_result', tool, ok: out.ok, structured, error: out.error?.message, latency_ms: out.latency_ms });
    return out;
  };

  const askShopper = async (question: string) => {
    emit({ kind: 'agent', text: question });
    const answer = await simulateShopper(provider, hidden, question);
    Object.assign(disclosed, answer.disclosed);
    if (answer.disclosed.chest_measurement_cm !== undefined && chestDisclosedAt === null) chestDisclosedAt = trace.length;
    emit({ kind: 'shopper', text: answer.reply, disclosed: answer.disclosed, note: answer.note });
    return answer.reply;
  };

  try {
    if (mode === 'service') client = await ResearchClient.connect(opts.mcpUrl, opts.benchmarkId ? 'benchmark' : 'agent', 'davinci-agent-test-client');
    const feed = mode === 'basic' ? basicFeed(candidates) : mode === 'enriched' ? enrichedFeed(candidates, knowledge) : undefined;
    emit({ kind: 'context', text: mode === 'service' ? 'Agent has the brand MCP tools (tools/list over Streamable HTTP).' : `Agent reads the ${mode} product feed only; no tools, no follow-up questions.`, feed });

    if (!provider) final = await scriptedAgent({ mode, scenario, candidates, knowledge, callTool, askShopper, emit });
    else final = await llmAgent({ provider, mode, needText: scenario.need_text, feed, client, callTool, askShopper, emit });
  } catch (e) {
    emit({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
  } finally {
    await client?.close().catch(() => {});
  }
  if (final) emit({ kind: 'final', final });

  // Ground truth: the engine, service mode, current release, with the facts the shopper actually disclosed.
  const truth = evaluate({ products: candidates, requirements: scenario.requirements, mode: 'service', context: disclosed, knowledge });
  const grades = grade({ mode, positive: scenario.eligibility === 'positive', truth, final, toolCalls, chestDisclosedAt });
  emit({ kind: 'grades', grades, truth: { product_id: truth[0].product.id, status: truth[0].status, size: truth[0].size ?? null, context: disclosed } });

  db.insert(t.agentRuns)
    .values({ id, mode, scenario_id: scenario.id, model, release_version: knowledge.version, benchmark_id: opts.benchmarkId ?? null, started_at: new Date().toISOString(), trace, outcome: final, grades })
    .run();
  return { id, mode, scenario_id: scenario.id, model, release_version: knowledge.version, final, grades, trace };
}

type CallTool = (tool: string, args: unknown) => ReturnType<ResearchClient['call']>;

async function llmAgent(o: {
  provider: LlmProvider;
  mode: Mode;
  needText: string;
  feed: unknown;
  client: ResearchClient | null;
  callTool: CallTool;
  askShopper: (q: string) => Promise<string>;
  emit: (e: TraceEvent) => void;
}): Promise<AgentFinal | null> {
  const tools: ChatTool[] = o.client
    ? (await o.client.listTools()).map((tl) => ({ name: tl.name, description: tl.description ?? '', input_schema: tl.inputSchema as Record<string, unknown> }))
    : [];
  const messages: ChatMessage[] = [{ role: 'user', content: [{ type: 'text', text: o.needText }] }];
  const system = systemPrompt(o.mode, o.feed);
  let questions = 0;
  for (let step = 0; step < 14; step++) {
    const resp = await o.provider.chat({ system, messages, tools, jsonSchema: AGENT_TURN_SCHEMA as unknown as Record<string, unknown>, effort: 'medium', maxTokens: 8000 });
    messages.push({ role: 'assistant', content: resp.content, raw: resp.raw });
    if (resp.stopReason === 'tool_use') {
      const results: ChatMessage['content'] = [];
      for (const b of resp.content) {
        if (b.type !== 'tool_use') continue;
        const out = await o.callTool(b.name, b.input);
        results.push(
          out.ok
            ? { type: 'tool_result', tool_use_id: b.id, content: JSON.stringify(out.result!.structuredContent) }
            : { type: 'tool_result', tool_use_id: b.id, content: out.error?.message ?? 'Tool error', is_error: true },
        );
      }
      messages.push({ role: 'user', content: results });
      continue;
    }
    if (resp.stopReason !== 'end_turn' || !resp.json) {
      o.emit({ kind: 'error', message: `Agent stopped without a valid answer (${resp.stopReason})` });
      return null;
    }
    const turn = resp.json as AgentTurn;
    if (turn.kind === 'ask_shopper' && o.mode === 'service' && questions < 3) {
      questions++;
      const reply = await o.askShopper(turn.message);
      messages.push({ role: 'user', content: [{ type: 'text', text: reply }] });
      continue;
    }
    o.emit({ kind: 'agent', text: turn.message });
    return toFinal(turn);
  }
  o.emit({ kind: 'error', message: 'Agent exceeded the step limit' });
  return null;
}

/** MOCK mode: deterministic scripted agent. Faithful to whatever data its mode exposes. */
async function scriptedAgent(o: {
  mode: Mode;
  scenario: NonNullable<ReturnType<typeof getScenario>>;
  candidates: Product[];
  knowledge: KnowledgeSnapshot;
  callTool: CallTool;
  askShopper: (q: string) => Promise<string>;
  emit: (e: TraceEvent) => void;
}): Promise<AgentFinal> {
  const fromStatus = (product_id: string | null, status: ProductStatus, size: string | null, unknowns: string[], message: string): AgentFinal => ({
    product_id: status === 'not_suitable' ? null : product_id,
    size,
    status,
    unknowns,
    limitations: [],
    message,
  });
  if (o.mode !== 'service') {
    // Reads the feed; can only conclude what the feed supports.
    const evals = evaluate({ products: o.candidates, requirements: o.scenario.requirements, mode: o.mode, context: {}, knowledge: o.knowledge });
    const top = evals[0];
    const unknowns = top.results.filter((r) => r.status === 'unknown').map((r) => r.label);
    const msg = `${top.product.name}: ${top.status.replace(/_/g, ' ')} based on the ${o.mode} feed.${unknowns.length ? ` Not established: ${unknowns.join(', ')}.` : ''}`;
    o.emit({ kind: 'agent', text: msg });
    return fromStatus(top.product.id, top.status, top.size ?? null, unknowns, msg);
  }
  const requirements = o.scenario.requirements.map((r) => ({ key: r.key, label: r.label, ...(r.value !== undefined ? { value: r.value } : {}) }));
  await o.callTool('find_products_for_need', { need_text: o.scenario.need_text, requirements });
  let res = (await o.callTool('evaluate_product_requirements', { requirements })).result?.structuredContent as DecisionResponse | undefined;
  if (res?.missing_user_inputs.includes('chest_measurement_cm')) {
    await o.askShopper('To suggest a size over your fleece, what is your chest measurement in cm, and do you prefer a regular or roomy fit?');
    const ctx = { chest_measurement_cm: o.scenario.shopper.chest_cm, preferred_fit: o.scenario.shopper.preferred_fit, layer: 'thick_fleece' };
    res = (await o.callTool('evaluate_product_requirements', { requirements, shopper_context: ctx })).result?.structuredContent as DecisionResponse | undefined;
  }
  const top = res!.candidates[0];
  const msg = `${top.name}: ${top.status.replace(/_/g, ' ')}${top.size ? `, size ${top.size}` : ''}. ${res!.next_step}.`;
  o.emit({ kind: 'agent', text: msg });
  return fromStatus(top.id, top.status, top.size, res!.unknown_product_facts, msg);
}
