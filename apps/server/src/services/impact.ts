import { MODES, evaluate, shopperSummary, summaryText, type Grades, type ShopperContext } from '@davinci/engine';
import type { Db } from '../db/client.js';
import * as t from '../db/schema.js';
import { listMcpLogs } from '../mcp/log.js';
import { getBrand, getProducts, getScenarios, listHandoffs, snapshot } from './knowledge.js';

const RESEARCH = ['find_products_for_need', 'evaluate_product_requirements', 'compare_products'];
/** Channels that represent a shopper journey (not discovery tests or benchmark batches). */
const JOURNEY_CHANNELS = ['shopper-card', 'host', 'agent', 'external'];

/**
 * Business-impact view model. Everything is computed locally from the engine and the service log:
 * counts, not percentages; no revenue, conversion or external-platform claims.
 */
export function buildImpact(db: Db, scenarioId: string) {
  const k = snapshot(db);
  const brand = getBrand(db);
  const products = getProducts(db);
  const scenarios = getScenarios(db);
  const productsFor = (ids: string[]) => ids.map((id) => products.find((p) => p.id === id)!);

  // A. Controlled engine comparison — identical supplied shopper context in every condition.
  const controlled = scenarios.map((s) => {
    const usesFit = s.requirements.some((r) => r.key === 'layer');
    const ctx: ShopperContext = usesFit ? { chest_measurement_cm: s.shopper.chest_cm, preferred_fit: s.shopper.preferred_fit, layer: 'thick_fleece' } : {};
    const framing = { brand, positive: s.eligibility === 'positive' };
    return {
      scenario_id: s.id,
      label: s.label,
      need_text: s.need_text,
      positive: s.eligibility === 'positive',
      supplied_context: usesFit ? `Chest ${s.shopper.chest_cm} cm · ${s.shopper.preferred_fit} fit` : 'No shopper detail needed',
      by_mode: MODES.map((mode) => {
        const evals = evaluate({ products: productsFor(s.candidate_product_ids), requirements: s.requirements, mode, context: ctx, knowledge: k });
        const sum = shopperSummary(evals, framing);
        return { mode, status: evals[0].status, product: evals[0].product.name, size: evals[0].size ?? null, kind: sum.kind };
      }),
    };
  });
  const counts = MODES.map((mode, i) => {
    const pos = controlled.filter((r) => r.positive);
    const neg = controlled.filter((r) => !r.positive);
    return {
      mode,
      qualified: pos.filter((r) => r.by_mode[i].status === 'verified_match').length,
      eligible: pos.length,
      negative_excluded: neg.filter((r) => r.by_mode[i].status === 'not_suitable').length,
      negative_unknown: neg.filter((r) => r.by_mode[i].status === 'unverified').length,
      negative_recommended: neg.filter((r) => ['verified_match', 'needs_clarification'].includes(r.by_mode[i].status)).length,
      negative_total: neg.length,
    };
  });

  // B. Interaction journey — clarification supplies a previously missing detail (interaction value, not causal uplift).
  const s = scenarios.find((x) => x.id === scenarioId) ?? scenarios[0];
  const framing = { brand, positive: s.eligibility === 'positive' };
  const cands = productsFor(s.candidate_product_ids);
  const beforeEvals = evaluate({ products: cands, requirements: s.requirements, mode: 'service', context: {}, knowledge: k });
  const before = shopperSummary(beforeEvals, framing);
  let after = null as null | { status: string; answer: string; kind: string };
  let received: string | null = null;
  if (before.kind === 'ask') {
    const ctx = { chest_measurement_cm: s.shopper.chest_cm, preferred_fit: s.shopper.preferred_fit, layer: 'thick_fleece' };
    const ev = evaluate({ products: cands, requirements: s.requirements, mode: 'service', context: ctx, knowledge: k });
    const sum = shopperSummary(ev, framing);
    after = { status: ev[0].status, answer: summaryText(sum), kind: sum.kind };
    received = `Chest ${s.shopper.chest_cm} cm · ${s.shopper.preferred_fit} fit (from the sample shopper profile)`;
  }

  // Observed in this demo — from the local service log and recorded demo actions.
  const logs = listMcpLogs(db, 2000).filter((l) => l.method === 'tools/call' && l.valid && JOURNEY_CHANNELS.includes(l.channel) && RESEARCH.includes(l.tool ?? ''));
  const withDetail = logs.filter((l) => l.tool === 'evaluate_product_requirements' && typeof (l.args as { shopper_context?: { chest_measurement_cm?: unknown } })?.shopper_context?.chest_measurement_cm === 'number');
  const gaps = [...new Set(logs.filter((l) => l.release_version === k.version).flatMap((l) => l.unknown_product_facts ?? []))];
  const runs = db.select({ model: t.agentRuns.model, grades: t.agentRuns.grades }).from(t.agentRuns).all();
  const check = (kind: 'scripted' | 'model') => {
    const rs = runs.filter((r) => (kind === 'scripted') === r.model.startsWith('mock:'));
    const g = (r: (typeof rs)[number]) => r.grades as Grades;
    return {
      runs: rs.length,
      incorrect: rs.filter((r) => g(r).recommendation_correct.pass === false).length,
      unsupported: rs.filter((r) => g(r).negative_outcome === 'wrongly_recommended' || g(r).response_fidelity.pass === false).length,
    };
  };

  return {
    release: k.version,
    north_star: 'Percentage of predefined eligible unbranded journeys ending with an accurate recommendation that satisfies the final requirements.',
    controlled: { rows: controlled, counts },
    journey: {
      scenario: { id: s.id, label: s.label, need_text: s.need_text, positive: s.eligibility === 'positive' },
      before: { status: beforeEvals[0].status, answer: before.kind === 'ask' ? [before.lead, before.reason].filter(Boolean).join(' ') : summaryText(before), kind: before.kind, question: before.question },
      received,
      after,
    },
    observed: {
      requests: logs.length,
      considered: logs.filter((l) => l.top_status).length,
      resolved: withDetail.length,
      qualified: logs.filter((l) => l.top_status === 'verified_match').length,
      handoffs: listHandoffs(db).length,
      gaps,
    },
    checks: { scripted: check('scripted'), model: check('model') },
  };
}
