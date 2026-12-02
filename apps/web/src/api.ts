export type Mode = 'basic' | 'enriched' | 'service';
export type ProductStatus = 'verified_match' | 'needs_clarification' | 'unverified' | 'not_suitable';
export type ReqStatus = 'met' | 'needs_shopper_input' | 'unknown' | 'not_met';

export interface ShopperContext {
  chest_measurement_cm?: number;
  preferred_fit?: 'regular' | 'roomy';
  layer?: string;
}

export interface Requirement {
  key: string;
  value?: string | number;
  label: string;
}

export interface Scenario {
  id: string;
  label: string;
  need_text: string;
  requirements: Requirement[];
  candidate_product_ids: string[];
  eligibility: 'positive' | 'negative';
}

export interface DecisionResponse {
  catalog_scope: string;
  knowledge_version: string;
  candidates: { id: string; name: string; status: ProductStatus; size: string | null }[];
  requirements_met: string[];
  requirements_not_met: { requirement: string; reason: string }[];
  missing_user_inputs: string[];
  unknown_product_facts: string[];
  trade_offs: string[];
  evidence: { requirement: string; basis: string; source_ids: string[] }[];
  purchase_options: { seller: string; url: string; availability: 'unknown' }[];
  freshness: { knowledge: string; offers: string };
  next_step: string;
}

export interface ShopperSummary {
  kind: 'match' | 'ask' | 'qualified' | 'mismatch' | 'none';
  lead: string;
  reason: string | null;
  tradeoff: string | null;
  question: string | null;
  size_note: string | null;
  gaps: string[];
  recommended: { id: string; name: string; size: string | null } | null;
}

export interface HostRequest {
  requirements: Requirement[];
  shopper_context: ShopperContext;
}

export interface CardDetail {
  headline: string;
  summary: ShopperSummary;
  scenario: { id: string; label: string; need_text: string } | null;
  shopper_context: ShopperContext;
  requirements: Requirement[];
  product_ids: string[];
  release: number;
  evaluations: {
    id: string;
    name: string;
    price_gbp: number;
    colour: string;
    weight_g: number | null;
    status: ProductStatus;
    size: string | null;
    results: { key: string; label: string; status: ReqStatus; reason: string }[];
  }[];
}

export interface ToolEvent {
  name: string;
  args: unknown;
  ok: boolean;
  structured?: DecisionResponse | null;
  text?: string | null;
  detail?: CardDetail | null;
  error?: string | { message: string } | null;
}

export interface AppState {
  brand: { name: string; short_name: string; domain: string };
  category: { label: string };
  release: { version: number; created_at: string; note: string; published_count: number };
  pending_changes: { id: string; title: string }[];
  shopper_context: ShopperContext;
  llm: { mock: boolean; provider: string; model: string };
  public_base_url: string;
  mcp_url: string;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T = any>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
    headers: init.body !== undefined ? { 'content-type': 'application/json' } : {},
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `Request failed (${res.status})`);
  return data as T;
}

/** POST that streams Server-Sent Events back (EventSource only supports GET). */
export async function postSse(path: string, body: unknown, onEvent: (event: string, data: any) => void, signal?: AbortSignal) {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
  if (!res.ok || !res.body) {
    const t = await res.text();
    throw new ApiError(res.status, (t && JSON.parse(t).error) || 'Stream failed');
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const ev = chunk.match(/^event: (.*)$/m)?.[1] ?? 'message';
      const data = chunk.match(/^data: (.*)$/m)?.[1];
      if (data) onEvent(ev, JSON.parse(data));
    }
  }
}

export async function callTool(tool: string, args: Record<string, unknown>): Promise<ToolEvent> {
  const r = await api<{ ok: boolean; structured: DecisionResponse | null; text: string | null; detail: CardDetail | null; error: { message: string } | null }>('/api/mcp/call', { body: { tool, args } });
  return { name: tool, args, ok: r.ok, structured: r.structured, text: r.text, detail: r.detail, error: r.error };
}
