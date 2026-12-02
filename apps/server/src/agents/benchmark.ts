import { randomUUID } from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import { MODES, type Mode } from '@davinci/engine';
import type { LlmProvider } from '@davinci/llm';
import type { Db } from '../db/client.js';
import * as t from '../db/schema.js';
import { currentRelease, getScenarios } from '../services/knowledge.js';
import { runAgent, type AgentRunResult } from './runner.js';

export interface CellResult {
  mode: Mode;
  scenario_id: string;
  positive: boolean;
  runs: number;
  correct: number;
  /** Positive: correct AND verified recommendation (Qualified Unbranded Recommendation). */
  qualified: number;
  connected_success: number | null;
  negative: { excluded: number; unknown: number; wrongly_recommended: number } | null;
  run_ids: string[];
}

export interface BenchmarkSummary {
  per_mode: Record<Mode, { qurr: { x: number; y: number }; negative: { excluded: number; unknown: number; wrongly_recommended: number; y: number }; cdsr: { x: number; y: number } | null }>;
  cells: CellResult[];
}

export const BENCHMARK_LABEL = 'Local benchmark on a fictional catalog with simulated shoppers; not evidence of external platform behaviour.';

export function summarise(runs: AgentRunResult[], positives: Record<string, boolean>): BenchmarkSummary {
  const cells: CellResult[] = [];
  for (const r of runs) {
    let c = cells.find((x) => x.mode === r.mode && x.scenario_id === r.scenario_id);
    if (!c) {
      const positive = positives[r.scenario_id];
      c = { mode: r.mode, scenario_id: r.scenario_id, positive, runs: 0, correct: 0, qualified: 0, connected_success: r.mode === 'service' ? 0 : null, negative: positive ? null : { excluded: 0, unknown: 0, wrongly_recommended: 0 }, run_ids: [] };
      cells.push(c);
    }
    c.runs++;
    c.run_ids.push(r.id);
    if (r.grades.recommendation_correct.pass) c.correct++;
    if (r.grades.qualified_recommendation) c.qualified++;
    if (r.grades.connected_success) c.connected_success!++;
    if (c.negative && r.grades.negative_outcome) c.negative[r.grades.negative_outcome]++;
  }
  const per_mode = Object.fromEntries(
    MODES.map((m) => {
      const mc = cells.filter((c) => c.mode === m);
      const pos = mc.filter((c) => c.positive);
      const neg = mc.filter((c) => !c.positive);
      return [
        m,
        {
          qurr: { x: pos.reduce((a, c) => a + c.qualified, 0), y: pos.reduce((a, c) => a + c.runs, 0) },
          negative: {
            excluded: neg.reduce((a, c) => a + c.negative!.excluded, 0),
            unknown: neg.reduce((a, c) => a + c.negative!.unknown, 0),
            wrongly_recommended: neg.reduce((a, c) => a + c.negative!.wrongly_recommended, 0),
            y: neg.reduce((a, c) => a + c.runs, 0),
          },
          cdsr: m === 'service' ? { x: mc.reduce((a, c) => a + (c.connected_success ?? 0), 0), y: mc.reduce((a, c) => a + c.runs, 0) } : null,
        },
      ];
    }),
  ) as BenchmarkSummary['per_mode'];
  return { per_mode, cells };
}

export function startBenchmark(opts: { db: Db; mcpUrl: string; provider: LlmProvider | null; n: number; modes?: Mode[]; scenarioIds?: string[]; onDone?: () => void }) {
  const { db } = opts;
  const id = randomUUID();
  const release = currentRelease(db).version;
  const scenarios = getScenarios(db).filter((s) => !opts.scenarioIds || opts.scenarioIds.includes(s.id));
  const modes = opts.modes ?? MODES;
  const config = { n: opts.n, modes, scenarios: scenarios.map((s) => s.id), model: opts.provider ? `${opts.provider.id}:${opts.provider.model}` : 'mock:scripted-agent', kind: opts.provider ? 'Model-driven runs' : 'Scripted contract checks', label: BENCHMARK_LABEL };
  db.insert(t.benchmarkRuns).values({ id, created_at: new Date().toISOString(), release_version: release, status: 'running', config, results: { done: 0, total: modes.length * scenarios.length * opts.n } }).run();

  const jobs: { mode: Mode; scenario: string }[] = [];
  for (const mode of modes) for (const s of scenarios) for (let i = 0; i < opts.n; i++) jobs.push({ mode, scenario: s.id });
  const positives = Object.fromEntries(scenarios.map((s) => [s.id, s.eligibility === 'positive']));

  const done = (async () => {
    const results: AgentRunResult[] = [];
    const concurrency = opts.provider ? 3 : 1;
    let next = 0;
    try {
      await Promise.all(
        Array.from({ length: concurrency }, async () => {
          while (next < jobs.length) {
            const j = jobs[next++];
            results.push(await runAgent({ db, mcpUrl: opts.mcpUrl, provider: opts.provider, scenarioId: j.scenario, mode: j.mode, benchmarkId: id }));
            db.update(t.benchmarkRuns).set({ results: { done: results.length, total: jobs.length } }).where(eq(t.benchmarkRuns.id, id)).run();
          }
        }),
      );
      db.update(t.benchmarkRuns).set({ status: 'complete', results: { done: results.length, total: jobs.length, ...summarise(results, positives) } }).where(eq(t.benchmarkRuns.id, id)).run();
    } catch (e) {
      db.update(t.benchmarkRuns).set({ status: 'failed', results: { done: results.length, total: jobs.length, error: String(e) } }).where(eq(t.benchmarkRuns.id, id)).run();
    } finally {
      opts.onDone?.();
    }
  })();
  return { id, release_version: release, config, done };
}

export function listBenchmarks(db: Db) {
  return db.select().from(t.benchmarkRuns).orderBy(desc(t.benchmarkRuns.created_at)).all();
}

export function getBenchmark(db: Db, id: string) {
  return db.select().from(t.benchmarkRuns).where(eq(t.benchmarkRuns.id, id)).get();
}
