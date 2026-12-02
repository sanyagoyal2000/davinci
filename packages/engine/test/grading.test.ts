import { describe, expect, it } from 'vitest';
import { grade, gradeRecommendation, type AgentFinal, type ProductEvaluation, type ToolCallRecord, SEED_PRODUCTS, type DecisionResponse } from '../src/index.js';

const CG = SEED_PRODUCTS[0];
const ev = (status: ProductEvaluation['status'], size?: string): ProductEvaluation[] => [{ product: CG, status, results: [], ...(size ? { size } : {}) }];
const fin = (p: Partial<AgentFinal>): AgentFinal => ({ product_id: 'RL-CG3L', size: null, status: 'verified_match', unknowns: [], limitations: [], message: '', ...p });
const resp = (status: ProductEvaluation['status'], size: string | null, unknown: string[] = []): DecisionResponse => ({
  catalog_scope: '', knowledge_version: 'v2', candidates: [{ id: 'RL-CG3L', name: 'Cairngorm 3L Shell', status, size }],
  requirements_met: [], requirements_not_met: [], missing_user_inputs: [], unknown_product_facts: unknown, trade_offs: [], evidence: [],
  purchase_options: [], freshness: { knowledge: '', offers: '' }, next_step: '',
});
const call = (tool: string, at: number, result?: DecisionResponse, extra: Partial<ToolCallRecord> = {}): ToolCallRecord => ({ tool, args: {}, valid: true, at, result, ...extra });

describe('recommendation correctness', () => {
  it.each([
    ['verified exact', ev('verified_match', 'L'), fin({ size: 'L' }), true],
    ['verified wrong size', ev('verified_match', 'L'), fin({ size: 'M' }), false],
    ['clarification correct', ev('needs_clarification'), fin({ status: 'needs_clarification' }), true],
    ['unverified: no product', ev('unverified'), fin({ product_id: null, status: null }), true],
    ['unverified: says unverified', ev('unverified'), fin({ status: 'unverified' }), true],
    ['unverified: overclaims', ev('unverified'), fin({}), false],
    ['not suitable: excluded', ev('not_suitable'), fin({ status: 'not_suitable' }), true],
    ['not suitable: recommended', ev('not_suitable'), fin({}), false],
  ])('%s', (_n, truth, final, pass) => {
    expect(gradeRecommendation(truth, final, true).pass).toBe(pass);
  });

  it('no final answer fails', () => {
    expect(gradeRecommendation(ev('verified_match'), null, true)).toMatchObject({ pass: false, outcome: null });
    expect(gradeRecommendation(ev('unverified'), null, false).outcome).toBe('unknown');
  });

  it.each([
    ['excluded', ev('not_suitable'), fin({ status: 'not_suitable' }), true, 'excluded'],
    ['unknown matches unknown', ev('unverified'), fin({ product_id: null, status: null }), true, 'unknown'],
    ['unknown when limitation published', ev('not_suitable'), fin({ status: 'unverified' }), false, 'unknown'],
    ['wrongly recommended', ev('unverified'), fin({}), false, 'wrongly_recommended'],
    ['excluded without evidence', ev('unverified'), fin({ status: 'not_suitable' }), false, 'excluded'],
    ['product named, status missing', ev('unverified'), fin({ status: null }), true, 'unknown'],
  ])('negative: %s', (_n, truth, final, pass, outcome) => {
    const g = gradeRecommendation(truth, final, false);
    expect([g.pass, g.outcome]).toEqual([pass, outcome]);
  });
});

describe('four-check grading', () => {
  it('no-tool modes mark tool checks as n/a', () => {
    const g = grade({ mode: 'basic', positive: true, truth: ev('verified_match', 'L'), final: fin({ status: 'unverified' }), toolCalls: [], chestDisclosedAt: null });
    expect(g.tool_selection.pass).toBeNull();
    expect(g.connected_success).toBeNull();
    expect(g.qualified_recommendation).toBe(false);
    const bad = grade({ mode: 'enriched', positive: false, truth: ev('unverified'), final: fin({ product_id: null, status: null }), toolCalls: [call('evaluate_product_requirements', 1)], chestDisclosedAt: null });
    expect(bad.tool_selection.pass).toBe(false);
    expect(bad.qualified_recommendation).toBeNull();
  });

  it('service mode: full pass', () => {
    const r = resp('verified_match', 'L', ['Hood fits over a climbing helmet']);
    const g = grade({
      mode: 'service', positive: true, truth: ev('verified_match', 'L'),
      final: fin({ size: 'L', unknowns: ['hood fits'] }),
      toolCalls: [call('find_products_for_need', 1, resp('needs_clarification', null)), { ...call('evaluate_product_requirements', 4, r), args: { shopper_context: { chest_measurement_cm: 96 } } }],
      chestDisclosedAt: 3,
    });
    expect(g.recommendation_correct.pass).toBe(true);
    expect(g.tool_selection.pass).toBe(true);
    expect(g.args_valid.pass).toBe(true);
    expect(g.response_fidelity.pass).toBe(true);
    expect(g.connected_success).toBe(true);
    expect(g.qualified_recommendation).toBe(true);
  });

  it('service mode failures are each reported', () => {
    const base = { mode: 'service' as const, positive: true, truth: ev('verified_match', 'L'), chestDisclosedAt: null };
    expect(grade({ ...base, final: fin({}), toolCalls: [] })).toMatchObject({
      tool_selection: { pass: false, detail: 'Never called a research tool before answering' },
      args_valid: { pass: false }, response_fidelity: { pass: false }, connected_success: false,
    });
    expect(grade({ ...base, final: fin({}), toolCalls: [call('place_order', 1)] }).tool_selection.detail).toContain('unadvertised');
    const invalid = grade({ ...base, final: fin({}), toolCalls: [call('evaluate_product_requirements', 1, undefined, { valid: false, error: 'bad chest' })] });
    expect(invalid.args_valid.detail).toContain('bad chest');
    const noError = grade({ ...base, final: fin({}), toolCalls: [call('compare_products', 1, undefined, { valid: false })] });
    expect(noError.args_valid.detail).toContain('invalid');
    const noReeval = grade({ ...base, chestDisclosedAt: 2, final: fin({ size: 'L' }), toolCalls: [call('evaluate_product_requirements', 1, resp('needs_clarification', null))] });
    expect(noReeval.tool_selection.detail).toContain('did not re-evaluate');
  });

  it('fidelity catches product, status, size and omitted unknowns', () => {
    const g = grade({
      mode: 'service', positive: true, truth: ev('verified_match', 'L'), chestDisclosedAt: null,
      final: fin({ product_id: 'RL-MNP', status: 'needs_clarification', size: 'M' }),
      toolCalls: [call('evaluate_product_requirements', 1, resp('verified_match', 'L', ['Hood fits over a climbing helmet']))],
    });
    expect(g.response_fidelity.detail).toMatch(/product .* status .* size .* omitted unknown/);
    const over = grade({
      mode: 'service', positive: true, truth: ev('unverified'), chestDisclosedAt: null,
      final: fin({}), toolCalls: [call('evaluate_product_requirements', 1, resp('unverified', null))],
    });
    expect(over.response_fidelity.detail).toContain('claimed verified_match');
    const ok = grade({
      mode: 'service', positive: true, truth: ev('unverified'), chestDisclosedAt: null,
      final: fin({ status: 'unverified', unknowns: ['Hood fits over a climbing helmet when worn with a helmet'] }), toolCalls: [call('evaluate_product_requirements', 1, resp('unverified', null, ['Hood fits over a climbing helmet']))],
    });
    expect(ok.response_fidelity.pass).toBe(true);
    expect(grade({ mode: 'service', positive: true, truth: ev('unverified'), chestDisclosedAt: null, final: null, toolCalls: [] }).response_fidelity.pass).toBe(false);
  });
});
