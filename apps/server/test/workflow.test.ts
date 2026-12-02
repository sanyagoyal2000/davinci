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

describe('approval and release workflow', () => {
  it('approved ≠ published: approval alone does not change any channel', async () => {
    await t.api('POST', '/api/proposals/kp-cg-layer/approve', {});
    expect((await evalS('s1')).top.status).toBe('unverified');
    const state = (await t.api('GET', '/api/state')).body;
    expect(state.release.version).toBe(1);
    expect(state.pending_changes.map((p: any) => p.id)).toEqual(['kp-cg-layer']);
  });

  it('publish creates a versioned release and changes the answer (AC2, AC3)', async () => {
    await t.api('POST', '/api/proposals/kp-cg-layer/approve', {});
    const pub = await t.api('POST', '/api/releases/publish', {});
    expect(pub.body).toEqual({ version: 2, published: ['kp-cg-layer'] });
    const clar = await evalS('s1');
    expect(clar.top.status).toBe('needs_clarification');
    expect(clar.response.missing_user_inputs).toEqual(['chest_measurement_cm']);
    const ok = await evalS('s1', { chest_measurement_cm: 96, preferred_fit: 'regular' });
    expect(ok.top).toMatchObject({ status: 'verified_match', size: 'L' });
    expect(ok.response.knowledge_version).toBe('v2');
    // Nothing left to publish.
    expect((await t.api('POST', '/api/releases/publish', {})).status).toBe(409);
  });

  it('negative scenario copy before and after the alpine limitation (AC4)', async () => {
    expect((await evalS('s3')).headline).toBe('No verified suitable Ridgeline product; relevant suitability remains unknown.');
    await t.api('POST', '/api/proposals/kp-cg-alpine/approve', {});
    await t.api('POST', '/api/releases/publish', {});
    expect((await evalS('s3')).headline).toBe('Not suitable: an approved limitation conflicts with the requirement.');
  });

  it('high-risk claim cannot be approved and the reason is returned (AC5)', async () => {
    const r = await t.api('POST', '/api/proposals/kp-cg-subzero/approve', {});
    expect(r.status).toBe(409);
    expect(r.body.error).toContain('High-risk claims cannot be approved');
    const p = (await t.api('GET', '/api/proposals')).body.find((x: any) => x.id === 'kp-cg-subzero');
    expect(p).toMatchObject({ status: 'held', risk: 'high' });
  });

  it('revoke creates a new release without the item', async () => {
    await t.api('POST', '/api/proposals/kp-cg-layer/approve', {});
    await t.api('POST', '/api/releases/publish', {});
    const r = await t.api('POST', '/api/proposals/kp-cg-layer/revoke', {});
    expect(r.body.release).toBe(3);
    expect((await evalS('s1')).top.status).toBe('unverified');
    const releases = (await t.api('GET', '/api/releases')).body;
    expect(releases.map((x: any) => x.version)).toEqual([3, 2, 1]);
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
    const p = (await t.api('GET', '/api/proposals/kp-cg-layer/preview')).body;
    expect(p.rows[0]).toMatchObject({ scenario_id: 's1', current: { status: 'unverified' }, proposed: { status: 'needs_clarification' } });
    const sub = (await t.api('GET', '/api/proposals/kp-cg-subzero/preview')).body;
    expect(sub.rows).toEqual([]);
    expect(sub.note).toContain('unsupported claim');
  });

  it('shopper context is server state shared by views; reset restores seed', async () => {
    await t.api('PUT', '/api/shopper-context', { chest_measurement_cm: 96, preferred_fit: 'regular' });
    expect((await t.api('GET', '/api/state')).body.shopper_context).toEqual({ chest_measurement_cm: 96, preferred_fit: 'regular' });
    expect((await t.api('PUT', '/api/shopper-context', { chest_measurement_cm: 20 })).status).toBe(400);
    await t.api('POST', '/api/demo/reset', {});
    expect((await t.api('GET', '/api/state')).body).toMatchObject({ shopper_context: {}, release: { version: 1 } });
  });

  it('validates request bodies', async () => {
    expect((await t.api('POST', '/api/evaluate', { scenario_id: 's1', mode: 'turbo' })).status).toBe(400);
    expect((await t.api('POST', '/api/evaluate', { scenario_id: 'zz', mode: 'basic' })).status).toBe(404);
  });

  it('basic and enriched previews never call tools and only use their data', async () => {
    const basic = (await t.api('POST', '/api/evaluate', { scenario_id: 's1', mode: 'basic' })).body;
    expect(basic.response.source).toBe('basic product feed');
    expect(basic.top.results.filter((r: any) => r.status === 'unknown').length).toBe(3);
    const logs = (await t.api('GET', '/api/mcp-logs')).body;
    expect(logs.length).toBe(0);
  });

  it('CORS allows only configured origins', async () => {
    const ok = await fetch(`${t.base}/api/state`, { headers: { origin: 'http://localhost:5173' } });
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    const bad = await fetch(`${t.base}/api/state`, { headers: { origin: 'https://evil.example' } });
    expect(bad.headers.get('access-control-allow-origin')).toBeNull();
  });
});
