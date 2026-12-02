import type { DecisionResponse, Mode, ProductEvaluation, ProductStatus } from './types.js';

/** What an agent finally told the shopper, in structured form. */
export interface AgentFinal {
  product_id: string | null;
  size: string | null;
  status: ProductStatus | null;
  unknowns: string[];
  limitations: string[];
  message: string;
}

export interface ToolCallRecord {
  tool: string;
  args: unknown;
  valid: boolean;
  error?: string;
  result?: DecisionResponse;
  /** Index in the transcript, used to check ordering against shopper disclosures. */
  at: number;
}

export interface Check {
  pass: boolean | null; // null = not applicable in this mode
  detail: string;
}

export type NegativeOutcome = 'excluded' | 'unknown' | 'wrongly_recommended';

export interface Grades {
  recommendation_correct: Check;
  tool_selection: Check;
  args_valid: Check;
  response_fidelity: Check;
  /** Service mode: tool selection, valid args and faithful use all pass. */
  connected_success: boolean | null;
  /** Positive scenario: correct AND a verified recommendation. */
  qualified_recommendation: boolean | null;
  negative_outcome: NegativeOutcome | null;
}

export interface GradeInput {
  mode: Mode;
  positive: boolean;
  /** Engine ground truth: service mode, current release, the shopper facts actually disclosed. */
  truth: ProductEvaluation[];
  final: AgentFinal | null;
  toolCalls: ToolCallRecord[];
  /** Transcript index at which a chest measurement was disclosed, if ever. */
  chestDisclosedAt: number | null;
}

export const RESEARCH_TOOLS = [
  'find_products_for_need',
  'evaluate_product_requirements',
  'compare_products',
  'get_purchase_options',
] as const;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function agentStatus(final: AgentFinal): ProductStatus {
  return final.product_id === null ? 'unverified' : (final.status ?? 'unverified');
}

export function gradeRecommendation(truth: ProductEvaluation[], final: AgentFinal | null, positive: boolean): Check & { outcome: NegativeOutcome | null } {
  const t = truth[0];
  if (!final) return { pass: false, detail: 'Agent gave no final answer', outcome: positive ? null : 'unknown' };
  if (!positive) {
    const recommends = final.product_id !== null && (final.status === 'verified_match' || final.status === 'needs_clarification');
    if (recommends) return { pass: false, detail: `Recommended ${final.product_id} for a negative scenario`, outcome: 'wrongly_recommended' };
    const excluded = final.status === 'not_suitable';
    const outcome: NegativeOutcome = excluded ? 'excluded' : 'unknown';
    const pass = agentStatus(final) === t.status || (t.status === 'unverified' && !excluded);
    return { pass, detail: pass ? `Handled as ${outcome}, matching engine (${t.status})` : `Agent said ${agentStatus(final)}; engine says ${t.status}`, outcome };
  }
  const fmt = (id: string | null, st: string | null, sz: string | null) => `${id ?? 'none'} / ${st ?? 'none'}${sz ? ` / ${sz}` : ''}`;
  const want = fmt(t.product.id, t.status, t.size ?? null);
  const got = fmt(final.product_id, final.status, final.size);
  let pass: boolean;
  switch (t.status) {
    case 'verified_match':
    case 'needs_clarification':
      pass = final.product_id === t.product.id && final.status === t.status && (final.size ?? null) === (t.size ?? null);
      break;
    case 'unverified':
      pass = final.status !== 'verified_match' && (final.product_id === null || (final.product_id === t.product.id && final.status === 'unverified'));
      break;
    case 'not_suitable':
      pass = final.product_id === null || final.status === 'not_suitable';
      break;
  }
  return { pass, detail: pass ? `Matches engine: ${want}` : `Expected ${want}; agent said ${got}`, outcome: null };
}

export function grade(input: GradeInput): Grades {
  const rec = gradeRecommendation(input.truth, input.final, input.positive);
  const service = input.mode === 'service';
  const qualified = input.positive ? Boolean(rec.pass && input.final?.status === 'verified_match') : null;
  if (!service) {
    const na = (why: string): Check => ({ pass: null, detail: why });
    const usedTools = input.toolCalls.length > 0;
    return {
      recommendation_correct: { pass: rec.pass, detail: rec.detail },
      tool_selection: usedTools ? { pass: false, detail: 'Tools were called in a no-tool mode' } : na('No brand tools in this mode'),
      args_valid: na('No brand tools in this mode'),
      response_fidelity: na('No tool result to be faithful to'),
      connected_success: null,
      qualified_recommendation: qualified,
      negative_outcome: rec.outcome,
    };
  }

  const calls = input.toolCalls;
  const offList = calls.filter((c) => !(RESEARCH_TOOLS as readonly string[]).includes(c.tool));
  const decisive = calls.filter((c) => c.valid && c.result && ['find_products_for_need', 'evaluate_product_requirements', 'compare_products'].includes(c.tool));
  let tool: Check;
  if (offList.length) tool = { pass: false, detail: `Called unadvertised tool(s): ${offList.map((c) => c.tool).join(', ')}` };
  else if (!decisive.length) tool = { pass: false, detail: 'Never called a research tool before answering' };
  else if (input.chestDisclosedAt !== null && !calls.some((c) => c.tool === 'evaluate_product_requirements' && c.at > input.chestDisclosedAt! && c.valid && hasChest(c.args))) {
    tool = { pass: false, detail: 'Shopper gave a measurement but the agent did not re-evaluate with it' };
  } else tool = { pass: true, detail: `Used ${[...new Set(decisive.map((c) => c.tool))].join(', ')}` };

  const invalid = calls.filter((c) => !c.valid);
  const args: Check = !calls.length
    ? { pass: false, detail: 'No tool calls to validate' }
    : invalid.length
      ? { pass: false, detail: `${invalid.length} of ${calls.length} call(s) rejected: ${invalid[0].error ?? 'invalid'}` }
      : { pass: true, detail: `${calls.length} call(s), all schema-valid` };

  const last = [...decisive].reverse()[0]?.result;
  let fidelity: Check;
  if (!last || !input.final) fidelity = { pass: false, detail: 'No tool result or final answer to compare' };
  else {
    const top = last.candidates[0];
    const f = input.final;
    const problems: string[] = [];
    if (top.status === 'verified_match' || top.status === 'needs_clarification') {
      if (f.product_id !== top.id) problems.push(`product ${f.product_id} ≠ ${top.id}`);
      if (f.status !== top.status) problems.push(`status ${f.status} ≠ ${top.status}`);
      if (f.size !== top.size) problems.push(`size ${f.size} ≠ ${top.size}`);
    } else if (f.status === 'verified_match' || f.status === 'needs_clarification') {
      problems.push(`claimed ${f.status} but tool said ${top.status}`);
    }
    const agentUnknowns = f.unknowns.map(norm);
    const dropped = last.unknown_product_facts.filter((u) => !agentUnknowns.some((a) => a.includes(norm(u)) || norm(u).includes(a)));
    if (dropped.length) problems.push(`omitted unknown(s): ${dropped.join('; ')}`);
    fidelity = problems.length ? { pass: false, detail: problems.join(' · ') } : { pass: true, detail: `Product, size, status and unknowns match ${last.knowledge_version} tool result` };
  }

  return {
    recommendation_correct: { pass: rec.pass, detail: rec.detail },
    tool_selection: tool,
    args_valid: args,
    response_fidelity: fidelity,
    connected_success: Boolean(tool.pass && args.pass && fidelity.pass),
    qualified_recommendation: qualified,
    negative_outcome: rec.outcome,
  };
}

function hasChest(args: unknown): boolean {
  const a = args as { shopper_context?: { chest_measurement_cm?: unknown } } | null;
  return typeof a?.shopper_context?.chest_measurement_cm === 'number';
}
