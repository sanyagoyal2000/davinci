import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type Mode, type ProductStatus } from '../api';
import { useToast } from '../ui';

const CONDITIONS: [Mode, string, string][] = [
  ['basic', 'Basic product data', 'The starting product feed only'],
  ['enriched', 'Enriched product data', 'Feed plus brand-approved, published knowledge'],
  ['service', 'Enriched data + decision service', 'The agent consults Ridgeline’s service'],
];
const OUTCOME: Record<ProductStatus, [string, string]> = {
  verified_match: ['Qualified recommendation', 'ok'],
  needs_clarification: ['Needs a shopper detail', 'clar'],
  unverified: ['Can’t confirm', 'unk'],
  not_suitable: ['Excluded with a reason', 'no'],
};

interface Impact {
  release: number;
  north_star: string;
  controlled: {
    rows: { scenario_id: string; label: string; need_text: string; positive: boolean; supplied_context: string; by_mode: { mode: Mode; status: ProductStatus; product: string; size: string | null }[] }[];
    counts: { mode: Mode; qualified: number; eligible: number; negative_excluded: number; negative_unknown: number; negative_recommended: number; negative_total: number }[];
  };
  journey: {
    scenario: { id: string; label: string; need_text: string; positive: boolean };
    before: { status: ProductStatus; answer: string; kind: string; question: string | null };
    received: string | null;
    after: { status: ProductStatus; answer: string } | null;
  };
  observed: { requests: number; considered: number; resolved: number; qualified: number; handoffs: number; gaps: string[] };
  checks: { scripted: { runs: number; incorrect: number; unsupported: number }; model: { runs: number; incorrect: number; unsupported: number } };
}

export function BusinessImpact({ scenarioId }: { scenarioId: string }) {
  const q = useQuery({ queryKey: ['impact', scenarioId], queryFn: () => api<Impact>(`/api/impact?scenario_id=${scenarioId}`), refetchInterval: 10000 });
  const d = q.data;
  if (!d) return <div className="muted">Loading…</div>;
  const svc = d.controlled.counts.find((c) => c.mode === 'service')!;
  const neg = d.controlled.rows.filter((r) => !r.positive);
  const o = d.observed;
  const steps: [string, string, number, string][] = [
    ['Relevant need', 'A shopper or their agent asks about a need', o.requests, 'requests received'],
    ['Product considered', 'Ridgeline products are evaluated against it', o.considered, 'evaluations returned'],
    ['Uncertainty resolved', 'A missing shopper detail is supplied and applied', o.resolved, 'details applied'],
    ['Qualified recommendation', 'An answer that matches the requirements checked', o.qualified, 'qualified answers'],
    ['Purchase handoff', 'The shopper picks the brand site or a retailer', o.handoffs, 'demo handoffs recorded'],
  ];

  return (
    <section aria-labelledby="bi-h1">
      <div className="page-head">
        <div>
          <div className="eyebrow">BUSINESS IMPACT · LOCAL PILOT EVIDENCE</div>
          <h1 id="bi-h1">Resolving uncertainty turns consideration into a qualified recommendation</h1>
          <p className="sub">
            Ridgeline is the pilot example; the same decision service is a reusable DaVinci capability for any client and supported AI platform. Everything below is counted in this local demo on fictional data.{' '}
            <span className="tip" tabIndex={0} aria-describedby="ns-tip">
              Production North Star
              <span className="tip-body" role="tooltip" id="ns-tip">{d.north_star}</span>
            </span>
          </p>
        </div>
      </div>

      <div className="card journey-card">
        <h2>The shopper journey this service supports</h2>
        <p className="muted small">The shopper’s agent consults the brand and receives a supported answer. Counts are what the local service has observed since the last reset.</p>
        <ol className="journey" data-testid="journey">
          {steps.map(([t, desc, n, unit], i) => (
            <li key={t} className="jstep">
              <div className="jnum">{i + 1}</div>
              <div className="jt">{t}</div>
              <div className="jd">{desc}</div>
              <div className="jn"><b>{n}</b> <span>{unit}</span></div>
            </li>
          ))}
        </ol>
        <p className="rl-fine">Handoffs count only clicks on the demo purchase buttons; no order is placed and no sale is recorded.</p>
      </div>

      <div className="impact-grid">
        <div className="card" data-testid="controlled">
          <h2>A · Controlled comparison</h2>
          <p className="muted small">Same scenarios and the same supplied shopper details in every condition. Only the product information changes. Equal outcomes are expected where the information is equivalent.</p>
          <div className="table-wrap">
            <table className="cmp">
              <thead>
                <tr>
                  <th scope="col">Scenario</th>
                  {CONDITIONS.map(([m, l, hint]) => <th scope="col" key={m} title={hint}>{l}</th>)}
                </tr>
              </thead>
              <tbody>
                {d.controlled.rows.map((r) => (
                  <tr key={r.scenario_id}>
                    <th scope="row">
                      {r.label}
                      {!r.positive && <span className="neg-tag">should not be recommended</span>}
                      <div className="rl-fine">{r.supplied_context}</div>
                    </th>
                    {r.by_mode.map((m) => (
                      <td key={m.mode}>
                        <span className={`out out-${OUTCOME[m.status][1]}`}>{!r.positive && m.status === 'not_suitable' ? 'Correctly excluded' : !r.positive && m.status === 'unverified' ? 'Not recommended (unknown)' : OUTCOME[m.status][0]}</span>
                        {r.positive && m.size ? <div className="rl-fine">{m.product} · {m.size}</div> : null}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Qualified recommendations</th>
                  {d.controlled.counts.map((c) => <td key={c.mode} data-testid={`count-${c.mode}`}><b>{c.qualified}</b> of {c.eligible} eligible</td>)}
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        <div className="card" data-testid="interaction">
          <h2>B · Interaction journey</h2>
          <p className="muted small">{d.journey.scenario.label}: “{d.journey.scenario.need_text}”</p>
          <div className="ij">
            <div className="ij-step">
              <div className="ij-h">Before any shopper detail</div>
              <p>{d.journey.before.answer}</p>
            </div>
            {d.journey.received ? (
              <>
                <div className="ij-step">
                  <div className="ij-h">Question asked</div>
                  <p>{d.journey.before.question}</p>
                </div>
                <div className="ij-step received">
                  <div className="ij-h">Information received</div>
                  <p data-testid="received">{d.journey.received}</p>
                </div>
                <div className="ij-step after">
                  <div className="ij-h">After clarification</div>
                  <p>{d.journey.after!.answer}</p>
                </div>
              </>
            ) : (
              <div className="ij-step"><div className="ij-h">Clarification</div><p>No shopper detail is missing in this scenario, so nothing is asked.</p></div>
            )}
          </div>
          <p className="rl-fine">Shows the value of the interaction itself, not a controlled causal uplift.</p>
        </div>
      </div>

      <div className="card" data-testid="quality">
        <h2>What this pilot can show</h2>
        <dl className="facts">
          <div><dt>Qualified recommendations in eligible sample scenarios</dt><dd><b>{svc.qualified}</b> of {svc.eligible} with the decision service (release v{d.release})</dd></div>
          <div><dt>Negative scenario handled correctly</dt><dd>{neg.length ? (svc.negative_excluded ? 'Excluded with an approved reason, a quality success' : svc.negative_recommended ? 'Wrongly recommended' : 'Not recommended; suitability remains unknown') : 'n/a'}</dd></div>
          <div><dt>Relevant questions resolved</dt><dd><b>{o.resolved}</b> shopper detail{o.resolved === 1 ? '' : 's'} supplied and applied</dd></div>
          <div><dt>Remaining product-evidence gaps</dt><dd>{o.gaps.length ? o.gaps.join(', ') : `None seen at release v${d.release}`}</dd></div>
          <div><dt>Purchase handoffs recorded</dt><dd><b>{o.handoffs}</b> (demo only)</dd></div>
          <div>
            <dt>Incorrect or unsupported recommendations</dt>
            <dd>
              {d.checks.scripted.runs ? `${d.checks.scripted.incorrect} incorrect · ${d.checks.scripted.unsupported} unsupported in ${d.checks.scripted.runs} scripted runs` : 'No agent runs yet'}
              {d.checks.model.runs ? ` · ${d.checks.model.incorrect} incorrect · ${d.checks.model.unsupported} unsupported in ${d.checks.model.runs} model-driven runs` : ''}
            </dd>
          </div>
        </dl>
        <p className="rl-fine">No revenue, conversion lift, external recommendation share or retailer sales are claimed from this demonstration.</p>
      </div>

      <details className="fold">
        <summary>Technical evaluation · agent contract checks</summary>
        <Benchmark />
      </details>
    </section>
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
