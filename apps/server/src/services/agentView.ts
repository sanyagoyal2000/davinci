import type { DecisionResponse, Requirement, ShopperContext, ShopperSummary } from '@davinci/engine';
import type { Db } from '../db/client.js';
import { ResearchClient } from '../mcp/client.js';
import { getJourneyRequirements, getShopperContext } from './knowledge.js';

export interface Exchange {
  tool: string;
  args: unknown;
  ok: boolean;
  result: DecisionResponse | null;
  summary: ShopperSummary | null;
  error: string | null;
  latency_ms: number;
}

/**
 * The agent's side of the current journey, produced by REAL calls to the local MCP server.
 * The sequence of calls is scripted here (no model chooses them); the page says so.
 */
export async function buildAgentView(db: Db, mcpUrl: string, scenarioId: string) {
  const { scenario, requirements, changed } = getJourneyRequirements(db, scenarioId);
  const ctx = getShopperContext(db);
  const needsDetail = requirements.some((r) => r.key === 'layer');
  const context: ShopperContext = needsDetail ? ctx : {};
  const client = await ResearchClient.connect(mcpUrl, 'agent-view', 'agent-view-orchestrator');
  const call = async (tool: string, args: Record<string, unknown>): Promise<Exchange> => {
    const out = await client.call(tool, args);
    const detail = out.result?._meta?.['davinci/detail'] as { summary?: ShopperSummary } | undefined;
    return {
      tool,
      args,
      ok: out.ok,
      result: (out.result?.structuredContent as unknown as DecisionResponse) ?? null,
      summary: detail?.summary ?? null,
      error: out.error?.message ?? null,
      latency_ms: out.latency_ms,
    };
  };
  // A changed journey is sent as explicit requirements only, so scenario defaults are not merged back in.
  const base = () => (changed ? {} : { scenario_id: scenario.id });
  const reqArgs = (reqs: Requirement[]) => reqs.map((r) => ({ key: r.key, label: r.label, ...(r.value !== undefined ? { value: r.value } : {}) }));
  try {
    const find = await call('find_products_for_need', { ...(changed ? {} : { need_text: scenario.need_text }), requirements: reqArgs(requirements) });
    // Step 4 shows what is known before any shopper detail, so "missing shopper input" is visible.
    const initial = await call('evaluate_product_requirements', { ...base(), requirements: reqArgs(requirements) });
    const missing = initial.result?.missing_user_inputs ?? [];
    const answered = missing.length > 0 && context.chest_measurement_cm !== undefined;
    const final = answered ? await call('evaluate_product_requirements', { ...base(), requirements: reqArgs(requirements), shopper_context: context }) : initial;
    const top = final.result?.candidates[0];
    const recommended = final.summary?.recommended ?? null;
    const purchase = recommended ? await call('get_purchase_options', { product_id: recommended.id, ...(recommended.size ? { size: recommended.size } : {}), market: 'GB' }) : null;
    const ids = final.result?.candidates.map((c) => c.id) ?? [];
    const compare = ids.length >= 2 ? await call('compare_products', { product_ids: ids, criteria: reqArgs(requirements), ...(answered ? { shopper_context: context } : {}) }) : null;
    return {
      run_type: 'Real local MCP server · scripted orchestration',
      run_note: 'These calls were made to the local Ridgeline decision service by a fixed sequence, not chosen by an AI model. No external assistant was involved.',
      scenario: { id: scenario.id, label: scenario.label, need_text: scenario.need_text, positive: scenario.eligibility === 'positive' },
      request: { requirements, changed, shopper_context: context },
      find,
      initial,
      clarification: {
        needed: missing.length > 0,
        missing,
        question: initial.summary?.question ?? null,
        answered,
        answer: answered ? `Chest ${context.chest_measurement_cm} cm · ${context.preferred_fit ?? 'regular'} fit` : null,
      },
      final,
      purchase,
      compare,
      resolved: Boolean(top && (top.status === 'verified_match' || top.status === 'not_suitable' || final.summary?.kind === 'mismatch')),
    };
  } finally {
    await client.close().catch(() => {});
  }
}
