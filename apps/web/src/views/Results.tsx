import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type Mode, type ProductStatus } from '../api';
import { useToast } from '../ui';

const CONDITIONS: [Mode, string, string][] = [
  ['basic', 'A · Basic data', 'The starting product feed only'],
  ['enriched', 'B · Enriched data', 'Feed plus brand-approved, published knowledge'],
  ['service', 'C · Enriched + service', 'The agent consults Ridgeline’s decision service'],
];
const OUTCOME: Record<ProductStatus, [string, string]> = {
  verified_match: ['Recommended', 'ok'],
  needs_clarification: ['Needs a shopper detail', 'clar'],
  unverified: ['Can’t confirm', 'unk'],
  not_suitable: ['Not suitable', 'no'],
};

interface Impact {
  release: number;
  north_star: string;
  comparison: {
    rows: { scenario_id: string; label: string; positive: boolean; inputs: string; by_mode: { mode: Mode; status: ProductStatus; product: string; size: string | null; unknown: string[] }[] }[];
    counts: { mode: Mode; qualified: number; eligible: number }[];
    differs: string[];
    b_equals_c: boolean;
  };
  journey: {
    situation: 'ask' | 'product_fact_missing' | 'no_detail_needed';
    start: { status: ProductStatus; answer: string };
    missing_detail: string | null;
    missing_fact: string | null;
    question: string | null;
    received: string | null;
    end: { status: ProductStatus; answer: string } | null;
  };
  results: {
    shopper_questions_resolved: number;
    brand_questions_answered: number;
    qualified: { x: number; y: number };
    gaps: string[];
    handoffs: number;
    negative: { handled: number; total: number; detail: { label: string; status: ProductStatus }[] };
  };
}

export function Results() {
  const q = useQuery({ queryKey: ['impact'], queryFn: () => api<Impact>('/api/impact'), refetchInterval: 10000 });
  const d = q.data;
  if (!d) return <div className="muted">Loading…</div>;
  const r = d.results;
  const j = d.journey;
  return (
    <div className="results">
      <div className="card" data-testid="results">
        <div className="card-h">
          <h2>Results</h2>
          <span className="tip" tabIndex={0} aria-describedby="ns-tip">
            North Star
            <span className="tip-body" role="tooltip" id="ns-tip">Production North Star: {d.north_star}</span>
          </span>
        </div>
        <dl className="facts five">
          <div><dt>Questions resolved</dt><dd><b>{r.shopper_questions_resolved}</b> shopper · <b>{r.brand_questions_answered}</b> brand</dd></div>
          <div><dt>Qualified recommendations</dt><dd><b>{r.qualified.x}</b> of {r.qualified.y} eligible sample journeys</dd></div>
          <div><dt>Remaining evidence gaps</dt><dd>{r.gaps.length ? r.gaps.join(', ') : 'None'}</dd></div>
          <div><dt>Demo purchase handoffs</dt><dd><b>{r.handoffs}</b></dd></div>
          <div><dt>Negative scenarios handled</dt><dd><b>{r.negative.handled}</b> of {r.negative.total} not recommended{r.negative.detail[0] ? ` (${r.negative.detail[0].status === 'not_suitable' ? 'excluded with a reason' : 'unknown'})` : ''}</dd></div>
        </dl>
        <p className="rl-fine">Local counts on fictional data, release v{d.release}. No revenue, lift or external share is claimed.</p>
      </div>

      <div className="results-grid">
        <div className="card" data-testid="comparison">
          <h2>Knowledge comparison</h2>
          <p className="small muted">Same needs and the same shopper inputs; only the product information changes.</p>
          <div className="table-wrap">
            <table className="cmp">
              <thead>
                <tr>
                  <th scope="col">Need</th>
                  {CONDITIONS.map(([m, l, hint]) => <th scope="col" key={m} title={hint}>{l}</th>)}
                </tr>
              </thead>
              <tbody>
                {d.comparison.rows.map((row) => (
                  <tr key={row.scenario_id}>
                    <th scope="row">
                      {row.label}
                      <div className="rl-fine">{row.positive ? row.inputs : 'Should not be recommended'}</div>
                    </th>
                    {row.by_mode.map((m) => (
                      <td key={m.mode} data-testid={`cmp-${row.scenario_id}-${m.mode}`}>
                        <span className={`out out-${OUTCOME[m.status][1]}`}>{!row.positive && m.status === 'unverified' ? 'Unknown · not recommended' : OUTCOME[m.status][0]}</span>
                        {m.size && <div className="rl-fine">Size {m.size}</div>}
                        {m.status === 'unverified' && m.unknown.length > 0 && <div className="rl-fine">{m.unknown[0]} unknown</div>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Recommended</th>
                  {d.comparison.counts.map((c) => <td key={c.mode}><b>{c.qualified}</b> of {c.eligible}</td>)}
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="rl-fine">{d.comparison.b_equals_c ? 'B and C match where the information is equivalent; the service adds the conversation (see the interaction journey).' : 'B and C differ where the service applies details the feed cannot.'}</p>
        </div>

        <div className="card" data-testid="interaction">
          <h2>Interaction journey</h2>
          <p className="small muted">Wet-weather hike, starting without a chest measurement.</p>
          <ol className="ij">
            <li className="ij-step"><div className="ij-h">Start</div><p>{j.start.answer}</p></li>
            {j.situation === 'ask' && (
              <>
                <li className="ij-step"><div className="ij-h">One missing detail</div><p>{j.missing_detail}: “{j.question}”</p></li>
                <li className="ij-step received"><div className="ij-h">Received</div><p data-testid="received">{j.received}</p></li>
                <li className="ij-step after"><div className="ij-h">Sized answer</div><p>{j.end!.answer}</p></li>
              </>
            )}
            {j.situation === 'product_fact_missing' && (
              <li className="ij-step gap"><div className="ij-h">Product fact missing</div><p>{j.missing_fact} isn’t published, so the service says so instead of asking the shopper for a measurement it can’t use yet.</p></li>
            )}
            {j.situation === 'no_detail_needed' && (
              <li className="ij-step"><div className="ij-h">Clarification</div><p>Nothing the shopper could add changes this decision.</p></li>
            )}
          </ol>
          <p className="rl-fine">Shows the value of the interaction, not a controlled causal uplift.</p>
        </div>
      </div>

      <details className="fold">
        <summary>Agent evaluation runs (technical)</summary>
        <Benchmark />
      </details>
    </div>
  );
}

function Benchmark() {
  const bench = useQuery({
    queryKey: ['bench'],
    queryFn: () => api<any>('/api/benchmarks/latest'),
    refetchInterval: (q) => (q.state.data?.latest?.status === 'running' ? 1000 : false),
  });
  const [n, setN] = useState(3);
  const qc = useQueryClient();
  const notify = useToast();
  const run = useMutation({
    mutationFn: () => api('/api/benchmarks', { body: { n } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['bench'] }),
    onError: (e: Error) => notify(e.message),
  });
  const latest = bench.data?.latest;
  const running = latest?.status === 'running';
  const pm = latest?.status === 'complete' ? latest.results.per_mode : null;
  return (
    <div className="fold-body">
      <p className="muted small">
        Each run plays the shopper’s agent end to end and checks four things: correct recommendation, appropriate tool selection, valid arguments and faithful use of the tool result. Without an API key the runs are <b>scripted contract checks</b>; only runs with a real model are model-driven. Neither is evidence of consumer ChatGPT or Muse behaviour.
      </p>
      <div className="runbar">
        <label className="inline-field small">Runs per cell <input type="number" min={1} max={10} value={n} onChange={(e) => setN(Math.max(1, Math.min(10, Number(e.target.value) || 1)))} /></label>
        <button className="btn small" onClick={() => run.mutate()} disabled={running || run.isPending} data-testid="run-benchmark">
          {running ? `Running ${latest.results?.done ?? 0}/${latest.results?.total ?? '…'}` : 'Run evaluation'}
        </button>
      </div>
      {pm && (
        <table className="ev-mini" data-testid="bench-table">
          <caption className="rl-fine" style={{ textAlign: 'left' }}>{latest.config.kind ?? 'Runs'} · release v{latest.release_version}</caption>
          <thead><tr><th>Measure</th>{CONDITIONS.map(([m, l]) => <th key={m}>{l}</th>)}</tr></thead>
          <tbody>
            <tr><td>Qualified recommendation (eligible)</td>{CONDITIONS.map(([m]) => <td key={m}>{pm[m] ? `${pm[m].qurr.x} of ${pm[m].qurr.y} runs` : '—'}</td>)}</tr>
            <tr><td>Negative: excluded / unknown / wrongly recommended</td>{CONDITIONS.map(([m]) => <td key={m}>{pm[m] ? `${pm[m].negative.excluded} / ${pm[m].negative.unknown} / ${pm[m].negative.wrongly_recommended}` : '—'}</td>)}</tr>
            <tr><td>Connected decision success</td>{CONDITIONS.map(([m]) => <td key={m}>{pm[m]?.cdsr ? `${pm[m].cdsr.x} of ${pm[m].cdsr.y} runs` : 'n/a'}</td>)}</tr>
          </tbody>
        </table>
      )}
      {bench.data?.by_release?.length > 1 && (
        <table className="ev-mini" data-testid="bench-by-release">
          <caption className="rl-fine" style={{ textAlign: 'left' }}>Qualified recommendations by release</caption>
          <thead><tr><th>Release</th>{CONDITIONS.map(([m, l]) => <th key={m}>{l}</th>)}</tr></thead>
          <tbody>
            {bench.data.by_release.map((b: any) => (
              <tr key={b.id}><td>v{b.release_version}</td>{CONDITIONS.map(([m]) => <td key={m}>{b.results.per_mode[m] ? `${b.results.per_mode[m].qurr.x} of ${b.results.per_mode[m].qurr.y}` : '—'}</td>)}</tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="rl-fine">{bench.data?.label}</p>
    </div>
  );
}
