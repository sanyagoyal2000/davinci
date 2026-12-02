/**
 * Personal Agent Protocol (Poppy) discovery — subset implementation.
 *
 * Field names verified against https://personalagentprotocol.org/docs/1.0/spec (section 3):
 *   protocol_version ("major.minor", required), organization { name, domain (required, must equal the
 *   serving host incl. non-443 port, case-insensitive), logo_uri? }, apis[] { type: "openapi"|"mcp", url, description }.
 *   At least one of agent / apis / web is required; clients ignore unknown fields and skip unknown api types.
 *
 * Implemented here: serving the document, and a test client that fetches it over HTTP, follows redirects
 * (each hop must be HTTPS), checks the final path is exactly /.well-known/poppy.json with no query, checks
 * organization.domain against the serving host, picks a compatible 1.x version, finds an MCP api with an
 * HTTPS url, then connects with the MCP SDK client.
 * NOT implemented: auth/issuer metadata, scopes, signed sessions (Poppy-Version header), supported_versions
 * documents, agent/web/tasks/extensions, account or payment actions.
 * Local-dev exception: when PAP_ALLOW_LOOPBACK_HTTP=true, http:// on loopback hosts is accepted and the
 * trace says so (the spec requires HTTPS and forbids loopback unless configured).
 */
import type { Brand } from '@davinci/engine';
import type { Config } from '../config.js';
import { ResearchClient } from '../mcp/client.js';
import { BLOCKED_MESSAGE } from '../mcp/server.js';

export const PAP_CONDITIONS = ['valid', 'domain', 'version', 'endpoint', 'missing', 'blocked'] as const;
export type PapCondition = (typeof PAP_CONDITIONS)[number];

export function hostOf(url: URL): string {
  // Spec: organization.domain includes the port when it is not 443.
  return url.port && url.port !== '443' ? `${url.hostname}:${url.port}` : url.hostname;
}

export function discoveryDocument(brand: Brand, config: Config) {
  const base = new URL(config.publicBaseUrl);
  return {
    protocol_version: '1.0',
    organization: {
      name: `${brand.name} (fictional)`,
      // The brand's production domain would be its own (e.g. ridgeline.example). This demo serves the
      // document from the DaVinci-hosted demo origin, so the domain must be that origin to validate.
      domain: hostOf(base),
    },
    apis: [
      {
        type: 'mcp',
        url: `${config.publicBaseUrl}/mcp`,
        description: 'Public product research: find products, check requirements, compare options and retrieve seller links. Operated by DaVinci Commerce for Ridgeline (pilot).',
      },
    ],
  };
}

/** Fault injection applied by the test harness to the fetched document (labelled in the trace). */
export function injectFault(doc: ReturnType<typeof discoveryDocument>, condition: PapCondition) {
  const d = structuredClone(doc) as Record<string, any>;
  if (condition === 'domain') d.organization.domain = 'different-brand.example';
  if (condition === 'version') d.protocol_version = '2.0';
  if (condition === 'endpoint') d.apis[0].url = 'http://ridgeline.example/agents/mcp';
  if (condition === 'missing') d.apis = [];
  return d;
}

const isLoopback = (u: URL) => ['localhost', '127.0.0.1', '[::1]', '::1'].includes(u.hostname);

export class DiscoveryError extends Error {}

function requireSecure(u: URL, what: string, allowLoopback: boolean): string | null {
  if (u.protocol === 'https:') return null;
  if (u.protocol === 'http:' && allowLoopback && isLoopback(u)) return `${what} uses http:// on loopback — accepted only because PAP_ALLOW_LOOPBACK_HTTP=true (local dev).`;
  throw new DiscoveryError(`${what} must use HTTPS.`);
}

export function validateDocument(doc: any, finalUrl: URL, allowLoopback: boolean) {
  const notes: string[] = [];
  const n = requireSecure(finalUrl, 'Discovery location', allowLoopback);
  if (n) notes.push(n);
  if (finalUrl.pathname !== '/.well-known/poppy.json' || finalUrl.search) throw new DiscoveryError('Discovery document must be served at exactly /.well-known/poppy.json without a query.');
  if (!doc || typeof doc !== 'object') throw new DiscoveryError('Discovery document is not a JSON object.');
  const domain = String(doc.organization?.domain ?? '').toLowerCase();
  if (!doc.organization?.name || domain !== hostOf(finalUrl).toLowerCase()) {
    throw new DiscoveryError(`Organization domain does not match the host serving the document (${domain || 'missing'} ≠ ${hostOf(finalUrl)}).`);
  }
  if (typeof doc.protocol_version !== 'string' || !/^1\.\d+$/.test(doc.protocol_version)) {
    throw new DiscoveryError(`No compatible protocol version (${doc.protocol_version}). This test client implements the 1.x discovery subset.`);
  }
  if (!doc.agent && !doc.apis?.length && !doc.web) throw new DiscoveryError('No supported API advertised: the document must declare at least one of agent, apis or web.');
  const api = (doc.apis ?? []).find((a: any) => a?.type === 'mcp');
  if (!api) throw new DiscoveryError('No supported API advertised: no MCP interface in apis[].');
  let endpoint: URL;
  try {
    endpoint = new URL(api.url);
  } catch {
    throw new DiscoveryError('MCP endpoint is not a valid URL.');
  }
  const m = requireSecure(endpoint, 'MCP endpoint', allowLoopback);
  if (m) notes.push(m);
  return { company: doc.organization.name as string, domain, version: doc.protocol_version as string, mcp: endpoint.toString(), notes };
}

export interface TraceEvent {
  title: string;
  description: string;
  exchange: unknown;
  fail?: boolean;
  elapsed: number;
}

export async function runDiscoveryTest(opts: {
  config: Config;
  condition: PapCondition;
  scenarioId: string;
  shopperContext: Record<string, unknown>;
  emit: (e: TraceEvent) => void;
}): Promise<{ ok: boolean }> {
  const { config, condition, emit } = opts;
  const started = Date.now();
  const add = (title: string, description: string, exchange: unknown, fail = false) => emit({ title, description, exchange, fail, elapsed: Date.now() - started });
  const allowLoopback = config.papAllowLoopbackHttp;
  let client: ResearchClient | null = null;
  try {
    // 1. Fetch the discovery document over HTTP, following redirects manually so each hop is checked.
    let url = new URL('/.well-known/poppy.json', config.publicBaseUrl);
    let res: Response | null = null;
    const hops: string[] = [];
    for (let i = 0; i < 5; i++) {
      requireSecure(url, 'Redirect target', allowLoopback);
      res = await fetch(url, { redirect: 'manual', headers: { accept: 'application/json' } });
      hops.push(`${res.status} ${url}`);
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        url = new URL(res.headers.get('location')!, url);
        continue;
      }
      break;
    }
    if (!res || !res.ok) throw new DiscoveryError(`Discovery document fetch failed (${res?.status ?? 'no response'}).`);
    const fetched = await res.json();
    const doc = condition === 'valid' || condition === 'blocked' ? fetched : injectFault(fetched, condition);
    add('Read brand discovery document', `GET ${url} · HTTP ${res.status}${doc !== fetched ? ' · fault injected by test harness after fetch' : ''}`, {
      request: { method: 'GET', url: url.toString(), hops },
      response: { status: res.status, content_type: res.headers.get('content-type'), body: doc },
      ...(doc !== fetched ? { fault_injection: { condition, original_body: fetched } } : {}),
    });

    // 2. Validate the selected fields.
    const identity = validateDocument(doc, url, allowLoopback);
    add('Validate discovery fields', 'Path, organization domain, compatible version and MCP endpoint checked', {
      checks: { exact_path_no_query: true, domain_matches_serving_host: true, compatible_version: identity.version, mcp_api_present: true, mcp_endpoint_secure: identity.notes.length ? 'loopback exception (dev)' : true },
      identity,
      not_checked: ['OAuth issuer / protected resource metadata', 'Signed sessions (Poppy-Version header)', 'supported_versions documents', 'Full conformance'],
    });

    // 3. Connect with the MCP SDK client and list tools.
    client = await ResearchClient.connect(identity.mcp, 'pap', 'pap-discovery-test-client');
    const tools = await client.listTools();
    add('Inspect advertised research tools', `${tools.length} tools via MCP Streamable HTTP · ${client.serverInfo().server?.name}`, {
      request: { jsonrpc: '2.0', method: 'tools/list', params: {} },
      response: { tools: tools.map((t) => ({ name: t.name, description: t.description, ui: (t._meta as any)?.ui ?? null })) },
    });

    if (condition === 'blocked') {
      const r = await client.call('place_order', { product_id: 'RL-CG3L', size: 'L' });
      add('Unadvertised account action rejected', r.error?.message ?? 'Unexpectedly accepted', { request: { jsonrpc: '2.0', method: 'tools/call', params: { name: 'place_order', arguments: { product_id: 'RL-CG3L', size: 'L' } } }, response: r.error ? { error: r.error } : r.result }, true);
      return { ok: Boolean(r.error?.message.includes(BLOCKED_MESSAGE)) };
    }

    const find = await client.call('find_products_for_need', { scenario_id: opts.scenarioId });
    add('Find candidates for the current scenario', find.ok ? `${(find.result!.structuredContent as any).candidates.length} candidate(s) · knowledge ${(find.result!.structuredContent as any).knowledge_version}` : find.error!.message, {
      request: { jsonrpc: '2.0', method: 'tools/call', params: { name: 'find_products_for_need', arguments: { scenario_id: opts.scenarioId } } },
      response: find.ok ? { structuredContent: find.result!.structuredContent } : { error: find.error },
    }, !find.ok);
    const evalArgs = { scenario_id: opts.scenarioId, shopper_context: opts.shopperContext };
    const ev = await client.call('evaluate_product_requirements', evalArgs);
    const decision = ev.result?.structuredContent as any;
    add('Evaluate with the shared decision engine', ev.ok ? `Computed from published knowledge ${decision.knowledge_version}` : ev.error!.message, {
      request: { jsonrpc: '2.0', method: 'tools/call', params: { name: 'evaluate_product_requirements', arguments: evalArgs } },
      response: ev.ok ? { structuredContent: decision, ui_resource: (ev.result!._meta as any)?.ui ?? 'declared on tool' } : { error: ev.error },
    }, !ev.ok);
    if (ev.ok) {
      add('Return the next supported step', decision.next_step, { decision, access: 'Public research only', note: 'No signed session, real merchant discovery or autonomous host selection is demonstrated.' });
    }
    return { ok: ev.ok };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    add('Discovery stopped', message, { error: { message }, tool_calls_executed: 0, meaning: 'Client-side discovery validation failure; the MCP server was not contacted.' }, true);
    return { ok: false };
  } finally {
    await client?.close().catch(() => {});
  }
}
