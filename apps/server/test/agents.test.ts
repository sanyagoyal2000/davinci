import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ChatRequest, ChatResponse, LlmProvider } from '@davinci/llm';
import { applyGuardrails, scriptedExtract } from '../src/agents/drafting.js';
import { startTestApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => {
  t = await startTestApp();
});
afterAll(() => t.close());
beforeEach(async () => {
  await t.api('POST', '/api/demo/reset', {});
});

// Layering guidance is published in the seed (release v1).
const publishLayer = async () => {};

describe('mock agent runs (scripted, graded on four checks)', () => {
  it('service mode asks the simulated shopper for chest and passes every check (AC6)', async () => {
    await publishLayer();
    const events = await t.sse('/api/agent-runs', { scenario_id: 's1', mode: 'service' });
    const trace = events.filter((e) => e.event === 'trace').map((e) => e.data);
    expect(trace.map((e: any) => e.kind)).toContain('shopper');
    expect(trace.find((e: any) => e.kind === 'shopper').disclosed).toEqual({ chest_measurement_cm: 96, preferred_fit: 'regular' });
    const evals = trace.filter((e: any) => e.kind === 'tool_call' && e.tool === 'evaluate_product_requirements');
    expect(evals.at(-1).args.shopper_context.chest_measurement_cm).toBe(96);
    const grades = trace.find((e: any) => e.kind === 'grades').grades;
    for (const k of ['recommendation_correct', 'tool_selection', 'args_valid', 'response_fidelity']) expect(grades[k].pass, k).toBe(true);
    const final = trace.find((e: any) => e.kind === 'final').final;
    expect(final).toMatchObject({ product_id: 'RL-CG3L', size: 'L', status: 'verified_match' });
    const done = events.find((e) => e.event === 'done')!.data;
    const stored = (await t.api('GET', `/api/agent-runs/${done.id}`)).body;
    expect(stored.release_version).toBe(1);
  });

  it('basic and enriched modes never call tools', async () => {
    await publishLayer();
    for (const mode of ['basic', 'enriched']) {
      const trace = (await t.sse('/api/agent-runs', { scenario_id: 's1', mode })).filter((e) => e.event === 'trace').map((e) => e.data);
      expect(trace.some((e: any) => e.kind === 'tool_call')).toBe(false);
      const g = trace.find((e: any) => e.kind === 'grades').grades;
      expect(g.tool_selection.pass).toBeNull();
    }
  });

  it('negative scenario is never wrongly recommended', async () => {
    const trace = (await t.sse('/api/agent-runs', { scenario_id: 's3', mode: 'service' })).filter((e) => e.event === 'trace').map((e) => e.data);
    expect(trace.find((e: any) => e.kind === 'grades').grades.negative_outcome).toBe('unknown');
  });

  it('benchmark stores counts per mode and per release', async () => {
    const start = await t.api('POST', '/api/benchmarks', { n: 1 });
    expect(start.status).toBe(200);
    let b: any;
    for (let i = 0; i < 100; i++) {
      b = (await t.api('GET', `/api/benchmarks/${start.body.id}`)).body;
      if (b.status !== 'running') break;
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(b.status).toBe('complete');
    expect(b.results.per_mode.basic.qurr).toEqual({ x: 0, y: 3 }); // basic data verifies nothing
    expect(b.results.per_mode.service.qurr).toEqual({ x: 2, y: 3 }); // s1 + s2; s4 waits for the helmet answer
    expect(b.results.per_mode.service.cdsr.y).toBe(4);
    expect(b.release_version).toBe(1);
    const latest = (await t.api('GET', '/api/benchmarks/latest')).body;
    expect(latest.label).toContain('not evidence of external platform behaviour');
    expect(latest.by_release[0].release_version).toBe(1);
  });
});

describe('host chat (mock) uses real MCP tools', () => {
  const NEED = 'I need rain protection for a 3-day Highland hike, under £200, worn over a thick fleece';
  it('routes a need, then applies a chest measurement as a separate field', async () => {
    await publishLayer();
    const first = (await t.api('POST', '/api/host/chat', { history: [], message: NEED })).body;
    expect(first.mock).toBe(true);
    expect(first.tools[0].structured.candidates[0].status).toBe('needs_clarification');
    expect(first.tools[0].detail.summary.kind).toBe('ask');
    expect(first.suggestions).toContain('My chest is 96 cm, regular fit');
    const second = (await t.api('POST', '/api/host/chat', { history: [], message: 'My chest is 96 cm, regular fit', request: first.request })).body;
    expect(second.tools[0].structured.candidates[0]).toMatchObject({ status: 'verified_match', size: 'L' });
    expect(second.request.shopper_context).toMatchObject({ chest_measurement_cm: 96, preferred_fit: 'regular' });
  });

  it('£150 budget follow-up updates the budget, keeps the measurement, and explains that nothing qualifies', async () => {
    await publishLayer();
    const first = (await t.api('POST', '/api/host/chat', { history: [], message: NEED })).body;
    const measured = (await t.api('POST', '/api/host/chat', { history: [], message: 'My chest is 96 cm', request: first.request })).body;
    const r = await t.api('POST', '/api/host/chat', { history: [], message: 'Actually my budget is £150. What would you recommend for the same trip?', request: measured.request });
    expect(r.status).toBe(200);
    const body = r.body;
    expect(body.reply).toContain('Updated your budget to £150');
    expect(body.reply).not.toMatch(/chest_measurement|<=140|Invalid/i);
    expect(body.tools[0].args.shopper_context.chest_measurement_cm).toBe(96);
    expect(body.request.requirements.find((x: any) => x.key === 'budget')).toMatchObject({ value: 150 });
    expect(body.request.requirements.map((x: any) => x.key).sort()).toEqual(['budget', 'layer', 'multiday', 'rain_sustained']);
    const sum = body.tools[0].detail.summary;
    expect(sum.kind).toBe('mismatch');
    expect(sum.recommended).toBeNull();
    expect(sum.reason).toContain('£185 is over budget');
    expect(body.tools[0].error).toBeUndefined();
  });

  it('unsupported text gets a helpful clarification, not a forced answer', async () => {
    const first = (await t.api('POST', '/api/host/chat', { history: [], message: NEED })).body;
    const r = (await t.api('POST', '/api/host/chat', { history: [], message: 'what do you think of the colour?', request: first.request })).body;
    expect(r.tools).toEqual([]);
    expect(r.reply).toContain('I can adjust your search');
    const bad = (await t.api('POST', '/api/host/chat', { history: [], message: 'my chest is 200 cm', request: first.request })).body;
    expect(bad.reply).toContain('outside the 70–140 cm range');
    expect(bad.tools).toEqual([]);
  });
});

describe('knowledge drafting guardrails', () => {
  const sources = [
    { id: 'a', product_id: 'P', type: 'spec' as const, title: '', body: 'Garment chest by size: S 100 cm.', count: 1, redacted: false },
    { id: 'b', product_id: 'P', type: 'review_summary' as const, title: '', body: 'many sized up over fleece', count: 9, redacted: true },
    { id: 'c', product_id: 'P', type: 'review_summary' as const, title: '', body: 'works in snow', count: 1, redacted: true },
  ];
  it('rejects non-verbatim quotes and unknown sources', () => {
    const r = applyGuardrails(
      [
        { kind: 'guidance', requirement_key: 'layer', title: 'x', statement: 'x', rule: null, evidence: [{ source_id: 'a', quote: 'Garment chest by size: S 101 cm.' }] },
        { kind: 'guidance', requirement_key: 'layer', title: 'x', statement: 'x', rule: null, evidence: [{ source_id: 'zz', quote: 'x' }] },
        { kind: 'guidance', requirement_key: 'layer', title: 'x', statement: 'x', rule: null, evidence: [] },
      ],
      sources,
    );
    expect(r.accepted).toHaveLength(0);
    expect(r.rejected[0].reason).toContain('not a verbatim substring');
  });
  it('marks single-source or review-only claims and unmeasured fit rules high risk', () => {
    const r = applyGuardrails(
      [
        { kind: 'claim', requirement_key: 'subzero', title: 'x', statement: 'x', rule: { status: 'met' }, evidence: [{ source_id: 'c', quote: 'works in snow' }] },
        { kind: 'guidance', requirement_key: 'layer', title: 'x', statement: 'x', rule: { type: 'ease_fit' }, evidence: [{ source_id: 'b', quote: 'many sized up' }, { source_id: 'c', quote: 'snow' }] },
        { kind: 'guidance', requirement_key: 'layer', title: 'x', statement: 'x', rule: { type: 'ease_fit' }, evidence: [{ source_id: 'a', quote: 'S 100 cm' }, { source_id: 'b', quote: 'sized up' }] },
        { kind: 'limitation', requirement_key: 'alpine', title: 'x', statement: 'x', rule: { status: 'not_met' }, evidence: [{ source_id: 'a', quote: 'Garment' }] },
      ],
      sources,
    );
    expect(r.accepted.map((a) => a.risk)).toEqual(['high', 'high', 'normal', 'normal']);
    expect(r.accepted[1].risk_reason).toContain('only by reviews');
    expect(r.accepted[1].risk_reason).toContain('garment measurements');
  });

  it('scripted extractor quotes verbatim and drafts land as pending; high risk cannot be approved', async () => {
    const all = (await t.api('GET', '/api/sources?product_id=RL-CG3L')).body;
    const r = await t.api('POST', '/api/sources/draft-proposals', { product_id: 'RL-CG3L', source_ids: all.map((s: any) => s.id) });
    expect(r.status).toBe(200);
    expect(r.body.rejected).toEqual([]);
    const kinds = r.body.created.map((c: any) => [c.requirement_key, c.risk, c.status]);
    expect(kinds).toEqual(expect.arrayContaining([['layer', 'normal', 'pending'], ['alpine', 'normal', 'pending'], ['subzero', 'high', 'pending']]));
    const sub = r.body.created.find((c: any) => c.requirement_key === 'subzero');
    expect((await t.api('POST', `/api/proposals/${sub.id}/approve`, {})).status).toBe(409);
    expect(scriptedExtract([])).toEqual([]);
  });

  it('an LLM that invents a quote is caught by the guardrail', async () => {
    const liar: LlmProvider = {
      id: 'anthropic',
      model: 'fake',
      async chat(_req: ChatRequest): Promise<ChatResponse> {
        return {
          content: [],
          raw: [],
          stopReason: 'end_turn',
          json: { proposals: [{ kind: 'claim', requirement_key: 'other', title: 'Fake', statement: 'Ultra breathable', rule: null, evidence: [{ source_id: 'src-cg-spec-v2', quote: 'ultra breathable membrane' }] }] },
        };
      },
    };
    const t2 = await startTestApp(liar);
    const r = await t2.api('POST', '/api/sources/draft-proposals', { product_id: 'RL-CG3L', source_ids: ['src-cg-spec-v2'] });
    expect(r.body.created).toEqual([]);
    expect(r.body.rejected[0].reason).toContain('verbatim');
    await t2.close();
  });
});
