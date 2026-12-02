import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => {
  t = await startTestApp();
});
afterAll(() => t.close());
beforeEach(async () => {
  await t.api('POST', '/api/demo/reset', {});
});

const evalS = async (scenario_id: string, shopper_context?: object) => (await t.api('POST', '/api/evaluate', { scenario_id, mode: 'service', ...(shopper_context ? { shopper_context } : {}) })).body;

describe('seed state: S1 can succeed without any brand action', () => {
  it('S1 asks for chest + fit, then sizes from the chart', async () => {
    const start = await evalS('s1');
    expect(start.top.status).toBe('needs_clarification');
    expect(start.response.missing_user_inputs).toEqual(['chest_measurement_cm']);
    expect((await evalS('s1', { chest_measurement_cm: 96, preferred_fit: 'regular' })).top).toMatchObject({ status: 'verified_match', size: 'L' });
    expect((await evalS('s1', { chest_measurement_cm: 100, preferred_fit: 'roomy' })).top).toMatchObject({ status: 'verified_match', size: 'XL' });
    const big = await evalS('s1', { chest_measurement_cm: 140, preferred_fit: 'regular' });
    expect(big.top.status).toBe('not_suitable');
    expect(big.headline).toContain('no available size provides 162 cm');
  });
});

describe('approval and release workflow (S4 helmet question)', () => {
  it('approved ≠ published: approval alone does not change any channel', async () => {
    expect((await evalS('s4')).top.status).toBe('unverified');
    await t.api('POST', '/api/proposals/kp-cg-helmet/approve', {});
    expect((await evalS('s4')).top.status).toBe('unverified');
    const state = (await t.api('GET', '/api/state')).body;
    expect(state.release.version).toBe(1);
    expect(state.pending_changes.map((p: any) => p.id)).toEqual(['kp-cg-helmet']);
  });

  it('publish creates a versioned release and answers S4', async () => {
    await t.api('POST', '/api/proposals/kp-cg-helmet/approve', {});
    expect((await t.api('POST', '/api/releases/publish', {})).body).toEqual({ version: 2, published: ['kp-cg-helmet'] });
    const after = await evalS('s4');
    expect(after.top).toMatchObject({ id: 'RL-CG3L', status: 'verified_match' });
    expect(after.response.knowledge_version).toBe('v2');
    expect((await t.api('POST', '/api/releases/publish', {})).status).toBe(409);
  });

  it('negative scenario copy before and after the alpine limitation', async () => {
    expect((await evalS('s3')).headline).toBe('No verified suitable Ridgeline product; relevant suitability remains unknown.');
    await t.api('POST', '/api/proposals/kp-cg-alpine/approve', {});
    await t.api('POST', '/api/releases/publish', {});
    expect((await evalS('s3')).headline).toBe('Not suitable: an approved limitation conflicts with the requirement.');
  });

  it('high-risk claim cannot be approved, by any sequence', async () => {
    for (const action of ['approve', 'hold', 'approve', 'ask-expert', 'approve']) await t.api('POST', `/api/proposals/kp-cg-subzero/${action}`, {});
    const r = await t.api('POST', '/api/proposals/kp-cg-subzero/approve', {});
    expect(r.status).toBe(409);
    expect(r.body.error).toContain('High-risk claims cannot be approved');
    const p = (await t.api('GET', '/api/proposals')).body.find((x: any) => x.id === 'kp-cg-subzero');
    expect(p).toMatchObject({ status: 'held', risk: 'high', published: false });
    expect((await t.api('POST', '/api/releases/publish', {})).status).toBe(409);
  });

  it('revoke creates a new release without the item', async () => {
    await t.api('POST', '/api/proposals/kp-cg-helmet/approve', {});
    await t.api('POST', '/api/releases/publish', {});
    const r = await t.api('POST', '/api/proposals/kp-cg-helmet/revoke', {});
    expect(r.body.release).toBe(3);
    expect((await evalS('s4')).top.status).toBe('unverified');
    expect((await t.api('GET', '/api/releases')).body.map((x: any) => x.version)).toEqual([3, 2, 1]);
  });

  it('hold, ask-expert and audit log', async () => {
    await t.api('POST', '/api/proposals/kp-cg-alpine/ask-expert', {});
    await t.api('POST', '/api/proposals/kp-cg-alpine/hold', {});
    expect((await t.api('POST', '/api/proposals/kp-mp-light/hold', {})).status).toBe(409);
    const audit = (await t.api('GET', '/api/audit')).body.map((a: any) => a.action);
    expect(audit.slice(0, 2)).toEqual(['hold', 'ask_expert']);
    expect((await t.api('POST', '/api/proposals/nope/approve', {})).status).toBe(404);
  });

  it('preview compares current vs proposed using the engine', async () => {
    const p = (await t.api('GET', '/api/proposals/kp-cg-helmet/preview')).body;
    expect(p.rows[0]).toMatchObject({ scenario_id: 's4', current: { status: 'unverified' }, proposed: { status: 'verified_match' } });
    const sub = (await t.api('GET', '/api/proposals/kp-cg-subzero/preview')).body;
    expect(sub.rows).toEqual([]);
    expect(sub.note).toContain('unsupported claim');
  });

  it('journey state is shared and reset restores the seed', async () => {
    await t.api('PUT', '/api/journey', { scenario_id: 's1', requirements: [{ key: 'budget', value: 150, label: 'Under £150' }], shopper_context: { chest_measurement_cm: 96, preferred_fit: 'regular' } });
    const j = (await t.api('GET', '/api/journey?scenario_id=s1')).body;
    expect(j).toMatchObject({ changed: true, shopper_context: { chest_measurement_cm: 96 } });
    expect((await t.api('PUT', '/api/shopper-context', { chest_measurement_cm: 20 })).status).toBe(400);
    await t.api('POST', '/api/demo/reset', {});
    expect((await t.api('GET', '/api/journey?scenario_id=s1')).body).toMatchObject({ changed: false, shopper_context: {} });
    expect((await t.api('GET', '/api/state')).body.release.version).toBe(1);
  });

  it('validates request bodies', async () => {
    expect((await t.api('POST', '/api/evaluate', { scenario_id: 's1', mode: 'turbo' })).status).toBe(400);
    expect((await t.api('POST', '/api/evaluate', { scenario_id: 'zz', mode: 'basic' })).status).toBe(404);
  });

  it('basic previews never call tools and only use their data', async () => {
    const basic = (await t.api('POST', '/api/evaluate', { scenario_id: 's1', mode: 'basic' })).body;
    expect(basic.response.source).toBe('basic product feed');
    expect(basic.top.results.filter((r: any) => r.status === 'unknown').length).toBe(3);
    expect((await t.api('GET', '/api/mcp-logs')).body.length).toBe(0);
  });

  it('CORS allows only configured origins', async () => {
    const ok = await fetch(`${t.base}/api/state`, { headers: { origin: 'http://localhost:5173' } });
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    const bad = await fetch(`${t.base}/api/state`, { headers: { origin: 'https://evil.example' } });
    expect(bad.headers.get('access-control-allow-origin')).toBeNull();
  });
});
