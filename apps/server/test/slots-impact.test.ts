import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { applyFollowUp, parseFollowUp } from '../src/agents/slots.js';
import { startTestApp } from './helpers.js';

describe('follow-up slot parsing keeps fields distinct', () => {
  it.each([
    ['Actually my budget is £150. What would you recommend for the same trip?', { budget: 150, chest: undefined }],
    ['my chest is 96 cm', { chest: 96, budget: undefined }],
    ['96cm, roomy please', { chest: 96, fit: 'roomy' }],
    ['under 150 and my chest is 100', { budget: 150, chest: 100 }],
    ['I can spend 180 pounds', { budget: 180 }],
    ['chest 150', { invalidChest: 150, chest: undefined }],
  ])('%s', (text, expected) => {
    const got = parseFollowUp(text) as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(expected)) expect(got[k], k).toBe(v);
  });

  it('changes only the field the shopper changed', () => {
    const reqs = [{ key: 'rain_sustained', label: 'Sustained rain' }, { key: 'budget', value: 200, label: 'Under £200' }];
    const a = applyFollowUp(reqs, { chest_measurement_cm: 96 }, parseFollowUp('my budget is £150'));
    expect(a.requirements).toEqual([{ key: 'rain_sustained', label: 'Sustained rain' }, { key: 'budget', value: 150, label: 'Under £150' }]);
    expect(a.context).toEqual({ chest_measurement_cm: 96 });
    const b = applyFollowUp(reqs, {}, parseFollowUp("it's only for light rain"));
    expect(b.requirements.map((r) => r.key)).toEqual(['budget', 'rain_light']);
  });
});

describe('results, comparison and handoffs', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  beforeAll(async () => { t = await startTestApp(); });
  afterAll(() => t.close());
  beforeEach(async () => { await t.api('POST', '/api/demo/reset', {}); });

  it('knowledge comparison: A differs where enrichment adds facts; B and C match on equal information', async () => {
    const imp = (await t.api('GET', '/api/impact')).body;
    const row = (id: string) => imp.comparison.rows.find((r: any) => r.scenario_id === id).by_mode.map((m: any) => m.status);
    expect(row('s1')).toEqual(['unverified', 'verified_match', 'verified_match']);
    expect(row('s2')).toEqual(['unverified', 'verified_match', 'verified_match']);
    expect(imp.comparison.differs).toEqual(['Wet-weather hike', 'City commute']);
    expect(imp.comparison.b_equals_c).toBe(true);
    expect(imp.comparison.rows[0].inputs).toBe('Chest 96 cm · regular');
  });

  it('interaction journey names the missing detail and never claims none is missing', async () => {
    const imp = (await t.api('GET', '/api/impact')).body;
    expect(imp.journey).toMatchObject({ situation: 'ask', missing_detail: 'Chest measurement and preferred fit', received: 'Chest 96 cm · regular fit', end: { status: 'verified_match' } });
    await t.api('POST', '/api/proposals/kp-cg-layer/revoke', {});
    const gap = (await t.api('GET', '/api/impact')).body.journey;
    expect(gap).toMatchObject({ situation: 'product_fact_missing', missing_fact: 'Fits over a thick fleece', received: null });
  });

  it('results count real activity and recorded handoffs; unanswered questions carry labelled sample counts', async () => {
    let imp = (await t.api('GET', '/api/impact')).body;
    expect(imp.results).toMatchObject({ shopper_questions_resolved: 0, brand_questions_answered: 0, handoffs: 0, qualified: { x: 2, y: 3 }, negative: { handled: 1, total: 1 } });
    expect(imp.results.gaps).toEqual(['Alpine winter climbing', 'Hood fits over a climbing helmet']);
    await t.api('POST', '/api/mcp/call', { tool: 'evaluate_product_requirements', args: { scenario_id: 's1', shopper_context: { chest_measurement_cm: 96 } } });
    await t.api('POST', '/api/handoffs', { seller: 'Ridgeline (brand site)', product_id: 'RL-CG3L', size: 'L' });
    await t.api('POST', '/api/proposals/kp-cg-helmet/approve', {});
    await t.api('POST', '/api/releases/publish', {});
    imp = (await t.api('GET', '/api/impact')).body;
    expect(imp.results).toMatchObject({ shopper_questions_resolved: 1, brand_questions_answered: 1, handoffs: 1, qualified: { x: 3, y: 3 } });
    expect(imp.results.gaps).toEqual(['Alpine winter climbing']);
    const u = (await t.api('GET', '/api/unanswered')).body;
    expect(u.questions.map((q: any) => q.fact)).toEqual(['Alpine winter climbing']);
    expect(u.questions[0].sample_count).toBe(6);
  });

  it('agent view: real MCP calls, labelled scripted orchestration, continuation keeps fields', async () => {
    await t.api('PUT', '/api/journey', { scenario_id: 's1', shopper_context: { chest_measurement_cm: 96, preferred_fit: 'regular', layer: 'thick_fleece' } });
    let v = (await t.api('GET', '/api/agent-view?scenario_id=s1')).body;
    expect(v.run_type).toBe('Real local MCP server · scripted orchestration');
    expect(v.clarification).toMatchObject({ needed: true, answered: true, answer: 'Chest 96 cm · regular fit' });
    expect(v.final.result.candidates[0]).toMatchObject({ id: 'RL-CG3L', status: 'verified_match', size: 'L' });
    expect(v.purchase.result.purchase_options).toHaveLength(2);
    expect(v.compare.result.trade_offs.length).toBeGreaterThan(0);
    const reqs = v.request.requirements.map((r: any) => (r.key === 'budget' ? { ...r, value: 150, label: 'Under £150' } : r));
    await t.api('PUT', '/api/journey', { scenario_id: 's1', requirements: reqs });
    v = (await t.api('GET', '/api/agent-view?scenario_id=s1')).body;
    expect(v.request.requirements.map((r: any) => r.key).sort()).toEqual(['budget', 'layer', 'multiday', 'rain_sustained']);
    expect(v.request.shopper_context).toMatchObject({ chest_measurement_cm: 96, preferred_fit: 'regular' });
    expect(v.final.summary.kind).toBe('mismatch');
    expect(v.purchase).toBeNull();
    expect(v.resolved).toBe(true);
  });
});
