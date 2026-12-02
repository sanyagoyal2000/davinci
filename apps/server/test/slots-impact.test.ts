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

describe('impact and handoffs', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  beforeAll(async () => { t = await startTestApp(); });
  afterAll(() => t.close());
  beforeEach(async () => { await t.api('POST', '/api/demo/reset', {}); });

  it('controlled comparison uses identical context; enriched may equal service', async () => {
    await t.api('POST', '/api/proposals/kp-cg-layer/approve', {});
    await t.api('POST', '/api/releases/publish', {});
    const imp = (await t.api('GET', '/api/impact?scenario_id=s1')).body;
    const s1 = imp.controlled.rows.find((r: any) => r.scenario_id === 's1');
    expect(s1.supplied_context).toBe('Chest 96 cm · regular fit');
    expect(s1.by_mode.map((m: any) => m.status)).toEqual(['unverified', 'verified_match', 'verified_match']);
    expect(imp.controlled.counts.map((c: any) => `${c.qualified}/${c.eligible}`)).toEqual(['1/2', '2/2', '2/2']);
    expect(imp.journey.before.kind).toBe('ask');
    expect(imp.journey.received).toContain('Chest 96 cm');
    expect(imp.journey.after.status).toBe('verified_match');
    expect(imp.north_star).toContain('eligible unbranded journeys');
  });

  it('counts only observed steps and recorded handoffs', async () => {
    let imp = (await t.api('GET', '/api/impact')).body;
    expect(imp.observed).toMatchObject({ requests: 0, handoffs: 0 });
    await t.api('POST', '/api/mcp/call', { tool: 'evaluate_product_requirements', args: { scenario_id: 's1' } });
    await t.api('POST', '/api/handoffs', { seller: 'Ridgeline direct', product_id: 'RL-CG3L', size: 'L' });
    imp = (await t.api('GET', '/api/impact')).body;
    expect(imp.observed).toMatchObject({ requests: 1, considered: 1, resolved: 0, qualified: 0, handoffs: 1 });
    expect(imp.observed.gaps).toEqual(['Fits over a thick fleece']);
  });
});
