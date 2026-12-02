import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, postSse, type Mode, type ProductStatus, type ReqStatus, type ShopperContext } from '../api';
import { useAppState, useScenarios } from '../App';
import { Json, ReqBadge, STATUS, ScreenFor, StatusBadge, useToast } from '../ui';

const MODES: [Mode, string][] = [
  ['basic', 'Basic data'],
  ['enriched', 'Enriched data'],
  ['service', 'Enriched + service'],
];
const MODE_NOTE: Record<Mode, string> = {
  basic: 'Agent reads the starting product feed only',
  enriched: 'Published knowledge in the feed; no brand tool is called; supplied shopper details are applied',
  service: 'Agent can call the brand decision service',
};

interface EvalResult {
  headline: string;
  next_step: string;
  release: number;
  shopper_context: ShopperContext;
  top: { id: string; name: string; price_gbp: number; status: ProductStatus; size: string | null; results: { key: string; label: string; status: ReqStatus; reason: string }[] };
  response: unknown;
  modes: { mode: Mode; status: ProductStatus; unknown: number }[];
  scenario: { requirements: { key: string; label: string }[] };
}

export function AgentConsole({ scenarioId, setScenarioId }: { scenarioId: string; setScenarioId: (s: string) => void }) {
  const [mode, setMode] = useState<Mode>('service');
  const scenarios = useScenarios().data ?? [];
  const state = useAppState().data;
  const sc = scenarios.find((s) => s.id === scenarioId);
  const ctx = state?.shopper_context ?? {};
  const ev = useQuery({
    queryKey: ['evaluate', scenarioId, mode, state?.release.version, JSON.stringify(ctx)],
    queryFn: () => api<EvalResult>('/api/evaluate', { body: { scenario_id: scenarioId, mode } }),
    enabled: !!state,
  });
  const svc = mode === 'service';
  const d = ev.data;
  const layerRow = d?.top.results.find((r) => r.key === 'layer');
  const needsChest = svc && !!layerRow && layerRow.status !== 'unknown';

  return (
    <section className="view on" id="v-agent" aria-labelledby="agent-h1">
      <div className="hdr">
        <div>
          <ScreenFor>Ridgeline and DaVinci teams · DaVinci portal</ScreenFor>
          <h1 id="agent-h1">From a shopping need to a supported decision</h1>
          <div className="sub">DaVinci portal · used by the Ridgeline and DaVinci teams to replay and inspect what agents ask the service. Agents themselves never see a screen.</div>
        </div>
      </div>
      <div className="bar">
        <span className="k" id="sc-label">Scenario</span>
        <div className="seg" role="group" aria-labelledby="sc-label">
          {scenarios.map((s) => (
            <button key={s.id} className={s.id === scenarioId ? 'on' : ''} aria-pressed={s.id === scenarioId} onClick={() => setScenarioId(s.id)}>
              {s.label}
              {s.eligibility === 'negative' ? ' (negative)' : ''}
            </button>
          ))}
        </div>
        <span className="muted small">{sc ? `“${sc.need_text}”` : ''}</span>
      </div>
      <div className="bar">
        <span className="k" id="md-label">Evaluation mode</span>
        <div className="seg" role="group" aria-labelledby="md-label">
          {MODES.map(([k, l]) => (
            <button key={k} className={k === mode ? 'on' : ''} aria-pressed={k === mode} onClick={() => setMode(k)}>
              {l}
            </button>
          ))}
        </div>
        <span className="muted small">{MODE_NOTE[mode]}</span>
      </div>

      <div className="grid-a">
        <div className="card">
          <div className="steps" data-testid="agent-steps">
            <div className={`step ${svc ? '' : 'off'}`}>
              <div className="num">1</div>
              <div>
                <div className="st-t">Service available</div>
                <div className="muted small">{svc ? 'Connected test client · MCP Streamable HTTP' : 'No service connected · agent reads product data only'}</div>
              </div>
            </div>
            <div className="step">
              <div className="num">2</div>
              <div>
                <div className="st-t">Find candidates</div>
                <div style={{ margin: '6px 0 8px' }}>{svc ? <span className="tool">find_products_for_need</span> : <span className="chip">feed search</span>}</div>
                {sc?.requirements.map((r) => (
                  <span key={r.key} className="chip" style={{ marginRight: 4 }}>
                    {r.label}
                  </span>
                ))}
              </div>
            </div>
            <div className={`step ${svc ? '' : 'off'}`}>
              <div className="num">3</div>
              <div>
                <div className="st-t">Resolve a missing detail</div>
                <div style={{ marginTop: 4 }}>{svc && <span className="tool">evaluate_product_requirements</span>}</div>
                <div style={{ marginTop: 6 }}>
                  {!svc ? (
                    <div className="muted small">No brand tool in this mode. The host may still ask its shopper for more information.</div>
                  ) : !needsChest ? (
                    <div className="muted small">
                      {sc?.requirements.some((r) => r.key === 'layer') ? 'Product evidence is not published yet. Review and publish guidance in the brand portal.' : 'No shopper detail needed for this scenario.'}
                    </div>
                  ) : (
                    <ShopperReply key={JSON.stringify(ctx)} ctx={ctx} />
                  )}
                </div>
              </div>
            </div>
            <div className="step">
              <div className="num">4</div>
              <div>
                <div className="st-t" style={{ marginBottom: 8 }}>
                  Result
                </div>
                {d && (
                  <div className="result" data-testid="agent-result">
                    <div className="rh" style={{ background: 'var(--bg)' }}>
                      <div>
                        <div style={{ fontWeight: 600 }}>
                          {d.top.name} · £{d.top.price_gbp}
                        </div>
                        <div className="small" style={{ color: 'var(--ink-2)' }} data-testid="agent-headline">
                          {d.headline}
                        </div>
                      </div>
                      <span data-testid="agent-status">
                        <StatusBadge s={d.top.status} />
                      </span>
                    </div>
                    {d.top.results.map((r) => (
                      <div className="rrow" key={r.key}>
                        <div>
                          {r.label}
                          <div className="why">{r.reason}</div>
                        </div>
                        <ReqBadge s={r.status} />
                      </div>
                    ))}
                    <div className="rrow" style={{ background: 'var(--dv-50)' }}>
                      <div>
                        <span style={{ fontWeight: 600 }}>Agent next step:</span> {d.next_step}
                      </div>
                      <span />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
        <div className="stack">
          <div className="card">
            <h2>{svc ? 'Decision response · evaluate_product_requirements' : 'What the agent can read · no service'}</h2>
            {d ? <Json value={d.response} id="decision-json" /> : <div className="muted">Loading…</div>}
          </div>
          <div className="card">
            <h2>What changed between modes</h2>
            <div className="muted small">Same scenario, same approvals, current release. Computed by the decision engine.</div>
            <div className="modes">
              {d?.modes.map((m) => (
                <div key={m.mode} className={`mode ${m.mode === mode ? 'cur' : ''}`}>
                  <div className="mt">{MODES.find((x) => x[0] === m.mode)![1]}</div>
                  <StatusBadge s={m.status} />
                  <div className="small" style={{ marginTop: 6, color: 'var(--ink-2)' }}>
                    {{ verified_match: 'All requirements verified', needs_clarification: 'Verified, awaiting one shopper detail', unverified: `${m.unknown} requirement(s) unknown`, not_suitable: 'Excluded with a stated reason' }[m.status]}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <LiveRun scenarioId={scenarioId} mode={mode} />
      <div className="foot">Illustrative local evaluation on a fictional catalog. Makes no claim about external recommendations or how a real host selects tools.</div>
    </section>
  );
}

function ShopperReply({ ctx }: { ctx: ShopperContext }) {
  const [chest, setChest] = useState(ctx.chest_measurement_cm?.toString() ?? '');
  const [fit, setFit] = useState(ctx.preferred_fit ?? 'regular');
  const [err, setErr] = useState('');
  const qc = useQueryClient();
  const notify = useToast();
  const save = useMutation({
    mutationFn: (c: ShopperContext) => api('/api/shopper-context', { method: 'PUT', body: c }),
    onSuccess: () => {
      notify('Response recomputed from the shared shopper context.');
      void qc.invalidateQueries();
    },
  });
  const send = () => {
    const n = Number(chest);
    if (!chest || !Number.isFinite(n) || n < 70 || n > 140) return setErr('Enter a measurement between 70 and 140 cm.');
    save.mutate({ chest_measurement_cm: n, preferred_fit: fit as 'regular' | 'roomy', layer: 'thick_fleece' });
  };
  return (
    <>
      <div className="small" style={{ color: 'var(--ink-2)' }}>
        Layering is known from the request. {ctx.chest_measurement_cm == null ? 'Chest measurement is missing.' : `Chest measurement received: ${ctx.chest_measurement_cm} cm.`}
      </div>
      <form className="reply" noValidate onSubmit={(e) => { e.preventDefault(); send(); }}>
        <div className="field">
          <label htmlFor="aChest">Chest measurement (cm)</label>
          <input id="aChest" type="number" min={70} max={140} step={0.1} placeholder="96" value={chest} onChange={(e) => { setChest(e.target.value); setErr(''); }} />
        </div>
        <div className="field">
          <label htmlFor="aFit">Preferred fit</label>
          <select id="aFit" value={fit} onChange={(e) => setFit(e.target.value as 'regular' | 'roomy')}>
            <option value="regular">Regular</option>
            <option value="roomy">Roomy</option>
          </select>
        </div>
        <button className="btn pri" type="submit">Send shopper reply</button>
        {ctx.chest_measurement_cm != null && (
          <button type="button" className="btn ghost" onClick={() => { setChest(''); save.mutate({}); }}>
            Clear
          </button>
        )}
        <div className="err" role="alert" aria-live="assertive">{err}</div>
      </form>
    </>
  );
}

// ---------- Live LLM agent run ----------
type Ev = { kind: string; [k: string]: any };

export function LiveRun({ scenarioId, mode }: { scenarioId: string; mode: Mode }) {
  const [events, setEvents] = useState<Ev[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const abort = useRef<AbortController | null>(null);
  const state = useAppState().data;
  const qc = useQueryClient();
  const run = async () => {
    setEvents([]);
    setError('');
    setRunning(true);
    abort.current = new AbortController();
    try {
      await postSse('/api/agent-runs', { scenario_id: scenarioId, mode }, (event, data) => {
        if (event === 'trace') setEvents((e) => [...e, data]);
        if (event === 'error') setError(data.message);
      }, abort.current.signal);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError((e as Error).message);
    } finally {
      setRunning(false);
      void qc.invalidateQueries({ queryKey: ['unanswered'] });
      void qc.invalidateQueries({ queryKey: ['runs'] });
    }
  };
  const grades = events.find((e) => e.kind === 'grades');
  const head = events.find((e) => e.kind === 'run');
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h2>Agent journey{head ? ` · ${head.mock ? 'Scripted MCP journey' : 'Model-driven run'}` : ''}</h2>
      <div className="muted small" style={{ marginBottom: 10 }}>
        The shopper's agent sees only the need text. In service mode it calls Ridgeline's MCP tools over HTTP; a simulated shopper answers from a hidden profile. Grading is deterministic.
        {state?.llm.mock ? <b> Mock LLM mode: this is a Scripted MCP journey (deterministic agent and shopper), not model-driven tool selection.</b> : <b> Model-driven: {state?.llm.model} chooses the tools itself.</b>} Not evidence of consumer ChatGPT or Muse behaviour.
      </div>
      <div className="runbar">
        <button className="btn pri" onClick={run} disabled={running} data-testid="run-agent">
          {running ? 'Running…' : state?.llm.mock ? 'Run scripted MCP journey' : 'Run model-driven agent'}
        </button>
        {running && <button className="btn" onClick={() => abort.current?.abort()}>Stop watching</button>}
        <span className="muted small">
          Scenario {scenarioId} · {MODES.find((m) => m[0] === mode)![1]}
          {head ? ` · ${head.model} · knowledge v${head.release}` : ''}
        </span>
      </div>
      {error && <div className="callout" role="alert">{error}</div>}
      <div className="grid-a">
        <div className="trace-live" data-testid="live-trace" aria-live="polite">
          {!events.length && <div className="trace-empty">Run the agent to stream its messages, tool selections, arguments and responses.</div>}
          {events.filter((e) => e.kind !== 'grades').map((e, i) => <TraceItem key={i} e={e} />)}
        </div>
        <div>
          {grades ? <Grades g={grades} /> : <div className="trace-empty">Grades appear when the run ends.</div>}
        </div>
      </div>
    </div>
  );
}

function TraceItem({ e }: { e: Ev }) {
  const who: Record<string, string> = { run: 'Run', context: 'Context', agent: 'Agent', tool_call: 'Tool selected', tool_result: 'Tool response', shopper: 'Simulated shopper', final: 'Final answer', error: 'Error' };
  let body: React.ReactNode = null;
  if (e.kind === 'run') body = <>“{e.need_text}”</>;
  else if (e.kind === 'context') body = <>{e.text}{e.feed && <pre>{JSON.stringify(e.feed, null, 2)}</pre>}</>;
  else if (e.kind === 'agent' || e.kind === 'error') body = e.text ?? e.message;
  else if (e.kind === 'tool_call') body = <><span className="tool">{e.tool}</span><pre>{JSON.stringify(e.args, null, 2)}</pre></>;
  else if (e.kind === 'tool_result')
    body = e.ok ? (
      <>
        <StatusBadge s={e.structured.candidates[0]?.status ?? 'unverified'} /> {e.structured.candidates[0]?.name} · {e.structured.knowledge_version} · {e.latency_ms} ms
        <pre>{JSON.stringify(e.structured, null, 2)}</pre>
      </>
    ) : (
      <span className="fail">Rejected: {e.error}</span>
    );
  else if (e.kind === 'shopper') body = <>{e.text}<div className="small muted">Disclosed: {JSON.stringify(e.disclosed)}{e.note ? ` · ${e.note}` : ''}</div></>;
  else if (e.kind === 'final') body = <pre>{JSON.stringify(e.final, null, 2)}</pre>;
  return (
    <div className={`tl k-${e.kind}`}>
      <div className="who">{who[e.kind] ?? e.kind}</div>
      <div>{body}</div>
    </div>
  );
}

function Grades({ g }: { g: Ev }) {
  const rows: [string, string][] = [
    ['recommendation_correct', '1 · Recommendation correct vs engine'],
    ['tool_selection', '2 · Tool selected appropriately'],
    ['args_valid', '3 · Arguments valid against schema'],
    ['response_fidelity', '4 · Faithful to the tool result'],
  ];
  return (
    <div data-testid="grades">
      <h3>Deterministic grades</h3>
      <div className="small muted">
        Engine ground truth for the facts the shopper disclosed: {g.truth.product_id} · {STATUS[g.truth.status as ProductStatus][0]}
        {g.truth.size ? ` · size ${g.truth.size}` : ''}
      </div>
      <div className="grades">
        {rows.map(([k, label]) => {
          const c = g.grades[k];
          return (
            <div className="grade" key={k} data-testid={`grade-${k}`}>
              <b className={c.pass === null ? 'na' : c.pass ? 'pass' : 'fail'}>{c.pass === null ? 'n/a' : c.pass ? 'Pass' : 'Fail'} · {label}</b>
              {c.detail}
            </div>
          );
        })}
      </div>
      {g.grades.connected_success !== null && (
        <p className="small">Connected decision success: <b className={g.grades.connected_success ? 'pass' : 'fail'}>{g.grades.connected_success ? 'yes' : 'no'}</b></p>
      )}
      {g.grades.negative_outcome && <p className="small">Negative scenario handling: <b>{g.grades.negative_outcome.replace(/_/g, ' ')}</b></p>}
      <p className="small muted">An optional LLM-judge is not used; all four checks are rule-based.</p>
    </div>
  );
}
