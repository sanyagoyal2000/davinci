import { MODES, evaluate, shopperSummary, summaryText, type ShopperContext } from '@davinci/engine';
import type { Db } from '../db/client.js';
import { SEED_RELEASE_V1 } from '@davinci/engine';
import { listMcpLogs } from '../mcp/log.js';
import { currentRelease, getBrand, getProducts, getScenarios, listHandoffs, snapshot } from './knowledge.js';

/** Channels that represent a shopper journey (not discovery tests or benchmark batches). */
const JOURNEY_CHANNELS = ['shopper-card', 'host', 'agent', 'agent-view', 'external'];

/**
 * Results for the brand workspace. Computed locally from the engine and the service log:
 * counts only; no revenue, lift or external-share claims.
 */
export function buildImpact(db: Db, _scenarioId = 's1') {
  const k = snapshot(db);
  const brand = getBrand(db);
  const products = getProducts(db);
  const scenarios = getScenarios(db);
  const productsFor = (ids: string[]) => ids.map((id) => products.find((p) => p.id === id)!);
  const profileCtx = (s: (typeof scenarios)[number]): ShopperContext =>
    s.requirements.some((r) => r.key === 'layer') ? { chest_measurement_cm: s.shopper.chest_cm, preferred_fit: s.shopper.preferred_fit, layer: 'thick_fleece' } : {};

  // Knowledge comparison — same scenarios, same shopper inputs; only the product information changes.
  const rows = scenarios.map((s) => {
    const ctx = profileCtx(s);
    const framing = { brand, positive: s.eligibility === 'positive' };
    return {
      scenario_id: s.id,
      label: s.label,
      positive: s.eligibility === 'positive',
      inputs: ctx.chest_measurement_cm ? `Chest ${ctx.chest_measurement_cm} cm · ${ctx.preferred_fit}` : 'No shopper detail needed',
      by_mode: MODES.map((mode) => {
        const evals = evaluate({ products: productsFor(s.candidate_product_ids), requirements: s.requirements, mode, context: ctx, knowledge: k });
        const top = evals[0];
        const sum = shopperSummary(evals, framing);
        const unknown = top.results.filter((r) => r.status === 'unknown').map((r) => r.label);
        return { mode, status: top.status, product: top.product.name, size: top.size ?? null, kind: sum.kind, unknown };
      }),
    };
  });
  const differs = rows.filter((r) => r.by_mode[0].status !== r.by_mode[1].status).map((r) => r.label);
  const bEqualsC = rows.every((r) => r.by_mode[1].status === r.by_mode[2].status);

  // Interaction journey — S1 starts without a chest measurement.
  const s1 = scenarios.find((s) => s.id === 's1')!;
  const f1 = { brand, positive: true };
  const cands = productsFor(s1.candidate_product_ids);
  const startEvals = evaluate({ products: cands, requirements: s1.requirements, mode: 'service', context: {}, knowledge: k });
  const start = shopperSummary(startEvals, f1);
  const layerRow = startEvals[0].results.find((r) => r.key === 'layer');
  let situation: 'ask' | 'product_fact_missing' | 'no_detail_needed';
  if (start.kind === 'ask') situation = 'ask';
  else if (layerRow?.status === 'unknown') situation = 'product_fact_missing';
  else situation = 'no_detail_needed';
  const ctx1 = profileCtx(s1);
  const endEvals = evaluate({ products: cands, requirements: s1.requirements, mode: 'service', context: ctx1, knowledge: k });
  const end = shopperSummary(endEvals, f1);

  // Results panel.
  const logs = listMcpLogs(db, 2000).filter((l) => l.method === 'tools/call' && l.valid && JOURNEY_CHANNELS.includes(l.channel));
  const shopperResolved = logs.filter((l) => l.tool === 'evaluate_product_requirements' && typeof (l.args as { shopper_context?: { chest_measurement_cm?: unknown } })?.shopper_context?.chest_measurement_cm === 'number').length;
  const published = new Set(currentRelease(db).published_proposal_ids);
  const brandAnswered = [...published].filter((id) => !SEED_RELEASE_V1.includes(id)).length;
  const svc = rows.map((r) => r.by_mode[2]);
  const eligible = rows.filter((r) => r.positive);
  const negative = rows.filter((r) => !r.positive);
  const gaps = [...new Set(rows.flatMap((r) => r.by_mode[2].unknown))];

  return {
    release: k.version,
    comparison: {
      rows,
      counts: MODES.map((mode, i) => ({ mode, qualified: eligible.filter((r) => r.by_mode[i].status === 'verified_match').length, eligible: eligible.length })),
      differs,
      b_equals_c: bEqualsC,
    },
    journey: {
      situation,
      start: { status: startEvals[0].status, answer: [start.lead, start.reason].filter(Boolean).join(' ') },
      missing_detail: situation === 'ask' ? 'Chest measurement and preferred fit' : null,
      missing_fact: situation === 'product_fact_missing' ? layerRow!.label : null,
      question: start.question,
      received: situation === 'ask' ? `Chest ${ctx1.chest_measurement_cm} cm · ${ctx1.preferred_fit} fit` : null,
      end: situation === 'ask' ? { status: endEvals[0].status, answer: summaryText(end) } : null,
    },
    results: {
      shopper_questions_resolved: shopperResolved,
      brand_questions_answered: brandAnswered,
      qualified: { x: svc.filter((m, i) => rows[i].positive && m.status === 'verified_match').length, y: eligible.length },
      gaps,
      handoffs: listHandoffs(db).length,
      negative: {
        handled: negative.filter((r) => r.by_mode[2].status === 'not_suitable' || r.by_mode[2].status === 'unverified').length,
        total: negative.length,
        detail: negative.map((r) => ({ label: r.label, status: r.by_mode[2].status })),
      },
    },
    north_star: 'Percentage of predefined eligible unbranded journeys ending with an accurate recommendation that satisfies the final requirements.',
  };
}
