import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, type DecisionResponse, type Requirement, type Scenario, type ShopperContext, type ShopperSummary } from '../api';
import { useAppState, useJourney } from '../App';
import { Json } from '../ui';
import { LiveRun } from './AgentConsole';

interface Exchange {
  tool: string;
  args: unknown;
  ok: boolean;
  result: DecisionResponse | null;
  summary: ShopperSummary | null;
  error: string | null;
  latency_ms: number;
}
interface AgentViewData {
  run_type: string;
  run_note: string;
  scenario: { id: string; label: string; need_text: string; positive: boolean };
  request: { requirements: Requirement[]; changed: boolean; shopper_context: ShopperContext };
  find: Exchange;
  initial: Exchange;
  clarification: { needed: boolean; missing: string[]; question: string | null; answered: boolean; answer: string | null };
  final: Exchange;
  purchase: Exchange | null;
  compare: Exchange | null;
  resolved: boolean;
}

const STATUS_WORD: Record<string, string> = { verified_match: 'Matches', needs_clarification: 'Needs a shopper detail', unverified: 'Not confirmed', not_suitable: 'Not suitable' };

function Inspect({ ex }: { ex: Exchange | null }) {
  if (!ex) return null;
  return (
    <details className="insp">
      <summary>
        Inspect <code>{ex.tool}</code> · {ex.ok ? `${ex.latency_ms} ms` : 'rejected'}
      </summary>
      <div className="insp-grid">
        <div>
          <div className="insp-h">Arguments</div>
          <Json value={ex.args} />
        </div>
        <div>
          <div className="insp-h">Response (structuredContent)</div>
          <Json value={ex.result ?? { error: ex.error }} />
        </div>
      </div>
    </details>
  );
}

function Step({ n, title, purpose, tool, children }: { n: number; title: string; purpose: string; tool?: string; children: ReactNode }) {
  return (
    <li className="astep">
      <div className="astep-n" aria-hidden="true">{n}</div>
      <div className="astep-b">
        <div className="astep-t">
          {title}
          {tool && <code className="tool">{tool}</code>}
        </div>
        <div className="astep-p">{purpose}</div>
        <div className="astep-c">{children}</div>
      </div>
    </li>
  );
}

export function AgentView({ scenarioId, setScenarioId, scenarios }: { scenarioId: string; setScenarioId: (s: string) => void; scenarios: Scenario[] }) {
  const state = useAppState().data;
  const journey = useJourney(scenarioId).data;
  const q = useQuery({
    queryKey: ['agent-view', scenarioId, state?.release.version, JSON.stringify(journey ?? null)],
    queryFn: () => api<AgentViewData>(`/api/agent-view?scenario_id=${scenarioId}`),
    enabled: !!journey,
  });
  const d = q.data;
  const ctx = d?.request.shopper_context ?? {};
  const initialRows = (d?.initial.result?.candidates ?? []).slice(0, 2);
  const finalTop = d?.final.result?.candidates[0];
  const tradeoff = d?.final.summary?.tradeoff ?? d?.compare?.result?.trade_offs[0] ?? null;

  return (
    <section aria-label="Agent view">
      <div className="view-bar">
        <label className="need-pick">
          <span>Example need</span>
          <select value={scenarioId} onChange={(e) => setScenarioId(e.target.value)}>
            {scenarios.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </label>
        {d && <span className="runtype" title={d.run_note} data-testid="run-type">{d.run_type}</span>}
      </div>
      <h1 className="view-h">What the shopper’s agent receives</h1>
      <p className="view-sub">Personal agents have no screen. This is the same exchange with Ridgeline’s service, made readable.</p>

      {d && (
        <div className="continuation" data-testid="continuation">
          <span className="cont-k">Current request</span>
          {d.request.requirements.map((r) => <span key={r.key} className="chip">{r.label}</span>)}
          {ctx.chest_measurement_cm !== undefined && <span className="chip">Chest {ctx.chest_measurement_cm} cm · {ctx.preferred_fit ?? 'regular'}</span>}
          {d.request.changed && <span className="cont-note">Changed in conversation; everything else kept</span>}
        </div>
      )}

      {!d ? (
        <div className="muted">Asking Ridgeline’s service…</div>
      ) : (
        <ol className="asteps" data-testid="agent-steps">
          <Step n={1} title="Need received" purpose="The agent passes on the shopper’s words, not a product name.">
            <blockquote className="need">“{d.scenario.need_text}”</blockquote>
          </Step>
          <Step n={2} title="Access route" purpose="How the agent reaches Ridgeline’s decision service.">
            <span className="assumed">Test connection, assumed</span> The shopper’s assistant is assumed to be connected to Ridgeline’s service. In production this would come from the host’s app directory or the brand’s discovery file (see PAP lab).
          </Step>
          <Step n={3} title="Candidates found" purpose="Ridgeline products that could meet the need are considered." tool="find_products_for_need">
            <ul className="cands">
              {(d.find.result?.candidates ?? []).map((c) => <li key={c.id}><b>{c.name}</b></li>)}
            </ul>
            <Inspect ex={d.find} />
          </Step>
          <Step n={4} title="Requirements evaluated" purpose="Each requirement is checked against brand-approved knowledge, before any shopper detail." tool="evaluate_product_requirements">
            <div className="reqgrid">
              {initialRows.map((c) => {
                const ev = d.initial.result!;
                const isTop = c.id === ev.candidates[0].id;
                // Contract detail lists the top candidate; per-product rows come from the summary of the top candidate.
                return (
                  <div key={c.id} className="reqcol">
                    <div className="reqcol-h">{c.name} <span className={`st st-${c.status}`}>{STATUS_WORD[c.status]}</span></div>
                    {isTop && (
                      <dl className="reqdl">
                        <dt>Met</dt><dd>{ev.requirements_met.join(', ') || '—'}</dd>
                        <dt>Not met</dt><dd>{ev.requirements_not_met.map((r) => r.requirement).join(', ') || '—'}</dd>
                        <dt>Missing shopper input</dt><dd>{ev.missing_user_inputs.length ? 'Chest measurement and fit' : '—'}</dd>
                        <dt>Unknown product fact</dt><dd>{ev.unknown_product_facts.join(', ') || '—'}</dd>
                      </dl>
                    )}
                    {!isTop && <div className="small muted">{d.initial.summary?.tradeoff ?? ''}</div>}
                  </div>
                );
              })}
            </div>
            <Inspect ex={d.initial} />
          </Step>
          <Step n={5} title="One clarification" purpose="Asked only when the answer changes the decision.">
            {d.clarification.needed ? (
              <>
                <p className="q">“{d.clarification.question}”</p>
                {d.clarification.answered ? (
                  <p className="ok-line" data-testid="clar-answer">Answered by the shopper: {d.clarification.answer}</p>
                ) : (
                  <p className="wait-line">Waiting for the shopper. Answer it in the Shopper view.</p>
                )}
              </>
            ) : (
              <p className="muted">Not needed: nothing the shopper could add would change this decision.</p>
            )}
          </Step>
          <Step n={6} title="Updated result and options" purpose="A decision the shopper can act on, the trade-off, and where to buy." tool="get_purchase_options">
            {finalTop && (
              <div className="final" data-testid="agent-final">
                <div className="final-lead">{d.final.summary?.lead}</div>
                {d.final.summary?.reason && <div>{d.final.summary.reason}</div>}
                {d.final.summary?.size_note && <div>{d.final.summary.size_note}</div>}
                {tradeoff && <div className="final-trade"><b>Trade-off:</b> {tradeoff} <code className="tool">compare_products</code></div>}
                {d.purchase?.result ? (
                  <ul className="routes">
                    {d.purchase.result.purchase_options.map((o) => <li key={o.seller}>{o.seller} · <span className="muted">demo link, availability unknown</span></li>)}
                  </ul>
                ) : (
                  <div className="muted small">No purchase options: nothing matches as stated.</div>
                )}
              </div>
            )}
            {d.resolved && <div className="ended">Exchange complete: the decision is resolved, so the agent stops asking.</div>}
            <Inspect ex={d.final} />
            <Inspect ex={d.purchase} />
            <Inspect ex={d.compare} />
          </Step>
        </ol>
      )}

      <details className="fold">
        <summary>Run a full agent journey (graded)</summary>
        <div className="fold-body">
          <p className="muted small">
            {state?.llm.mock
              ? 'No API key is configured, so this runs as a scripted MCP journey: real calls to the local service, but the sequence is fixed. It is not evidence that an external model chose the service.'
              : `${state?.llm.model} chooses the tools itself (model-driven). It runs against the local service only.`}
          </p>
          <LiveRun scenarioId={scenarioId} mode="service" />
        </div>
      </details>
    </section>
  );
}
