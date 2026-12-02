import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { useAppState } from '../App';
import { KIND_LABEL, QUALIFICATIONS, WHY, questionFor } from '../copy';
import { Badge, useToast } from '../ui';
import { Results } from './Results';

interface Proposal {
  id: string;
  product_id: string;
  kind: 'guidance' | 'limitation' | 'claim';
  requirement_key: string;
  title: string;
  statement: string;
  evidence: { source_id: string; quote: string }[];
  status: 'pending' | 'approved' | 'held';
  created_by: 'llm' | 'human';
  risk: 'normal' | 'high';
  risk_reason: string | null;
  expert_requested: boolean;
  published: boolean;
  staged: boolean;
}
interface Source { id: string; product_id: string; type: string; title: string; body: string; count: number; redacted: boolean }
interface Product { id: string; name: string }

type Group = 'review' | 'approved' | 'published' | 'blocked';
const GROUPS: [Group, string][] = [
  ['review', 'Needs review'],
  ['approved', 'Approved, awaiting publication'],
  ['published', 'Published'],
  ['blocked', 'Blocked / evidence needed'],
];
export function groupOf(p: Proposal): Group {
  if (p.published) return 'published';
  if (p.staged) return 'approved';
  if (p.status === 'held' || p.risk === 'high' || p.expert_requested) return 'blocked';
  return 'review';
}
const REQ_LABEL: Record<string, string> = { layer: 'Fits over a thick fleece', alpine: 'Alpine winter climbing', helmet_compatible: 'Hood fits over a climbing helmet', multiday: 'Multi-day hiking', rain_sustained: 'Sustained rain' };
const SOURCE_TYPE: Record<string, string> = { spec: 'Product specification', support_record: 'Support records', review_summary: 'Reviews', product_team_brief: 'Product team' };

export function BrandWorkspace({ sel, setSel, tab, setTab }: { sel: string; setSel: (id: string) => void; tab: 'questions' | 'results'; setTab: (t: 'questions' | 'results') => void }) {
  const proposals = useQuery({ queryKey: ['proposals'], queryFn: () => api<Proposal[]>('/api/proposals') });
  const sources = useQuery({ queryKey: ['sources'], queryFn: () => api<Source[]>('/api/sources') });
  const products = useQuery({ queryKey: ['products'], queryFn: () => api<Product[]>('/api/products'), staleTime: Infinity });
  const unanswered = useQuery({ queryKey: ['unanswered'], queryFn: () => api<any>('/api/unanswered') });
  const state = useAppState().data;
  const qc = useQueryClient();
  const notify = useToast();
  const list = proposals.data ?? [];
  const p = list.find((x) => x.id === sel) ?? list.find((x) => groupOf(x) === 'review') ?? list[0];
  const pname = (id: string) => products.data?.find((x) => x.id === id)?.name ?? id;
  const asked = (q: Proposal) => {
    const u = (unanswered.data?.questions ?? []).find((x: any) => x.requirement_key === q.requirement_key || x.fact === REQ_LABEL[q.requirement_key]);
    if (!u) return null;
    const parts = [u.sample_count ? `${u.sample_count} sample requests` : null, u.count ? `${u.count} this session` : null].filter(Boolean);
    return parts.length ? `Asked: ${parts.join(' + ')}` : null;
  };

  const publish = useMutation({
    mutationFn: () => api<{ version: number }>('/api/releases/publish', { body: {} }),
    onSuccess: (r) => {
      notify(`Release v${r.version} published to the local decision service. Shopper answers and agent responses now use it. External destinations require connected adapters.`);
      void qc.invalidateQueries();
    },
    onError: (e: Error) => notify(e.message),
  });
  const pending = state?.pending_changes.length ?? 0;

  return (
    <section aria-labelledby="ws-h1">
      <div className="view-bar">
        <h1 id="ws-h1" className="view-h" style={{ margin: 0 }}>Ridgeline workspace</h1>
        <div className="seg seg-sm" role="tablist" aria-label="Workspace">
          <button role="tab" aria-selected={tab === 'questions'} className={tab === 'questions' ? 'on' : ''} onClick={() => setTab('questions')}>Questions</button>
          <button role="tab" aria-selected={tab === 'results'} className={tab === 'results' ? 'on' : ''} onClick={() => setTab('results')} data-testid="results-tab">Results</button>
        </div>
      </div>
      <p className="view-sub">Turn what shoppers and their agents can’t get answered into published product knowledge.</p>
      {tab === 'results' ? <Results /> : <>

      <div className="publish-bar" data-testid="publish-bar">
        <div>
          <b>Release v{state?.release.version ?? '…'} is live.</b>{' '}
          <span className="muted">{pending ? `${pending} approved change${pending > 1 ? 's' : ''} awaiting publication.` : 'No approved changes waiting.'}</span>
        </div>
        <button className="btn pri" onClick={() => publish.mutate()} disabled={!pending || publish.isPending} data-testid="publish">
          Publish approved changes
        </button>
      </div>

      <div className="ws">
        <nav className="ws-queue" aria-label="Knowledge questions" data-testid="queue">
          {GROUPS.map(([g, label]) => {
            const items = list.filter((x) => groupOf(x) === g);
            return (
              <div key={g} className="ws-group">
                <div className="ws-group-h">{label} <span className="ws-count">{items.length}</span></div>
                {!items.length && <div className="ws-empty">Nothing here</div>}
                {items.map((q) => (
                  <button key={q.id} type="button" className={`ws-item ${q.id === p?.id ? 'sel' : ''}`} aria-pressed={q.id === p?.id} onClick={() => setSel(q.id)} data-testid={`q-${q.id}`}>
                    <span className="ws-item-q">{questionFor(q.requirement_key, pname(q.product_id))}</span>
                    <span className="ws-item-m">{KIND_LABEL[q.kind]}{q.created_by === 'llm' ? ' · drafted' : ''}{q.expert_requested && !q.published ? ' · evidence requested' : ''}</span>
                    {asked(q) && <span className="ws-item-c" data-testid={`count-${q.id}`}>{asked(q)}</span>}
                  </button>
                ))}
              </div>
            );
          })}
        </nav>
        {p && <Detail p={p} product={pname(p.product_id)} sources={sources.data ?? []} asked={unanswered.data?.questions ?? []} />}
      </div>

      <div className="ws-secondary">
        <RouteStatus release={state?.release.version} />
        <details className="fold">
          <summary>Draft proposals from sources</summary>
          <DraftPanel sources={sources.data ?? []} onCreated={setSel} />
        </details>
        <details className="fold">
          <summary>Release history</summary>
          <ReleaseHistory />
        </details>
      </div>
      </>}
    </section>
  );
}

function Detail({ p, product, sources, asked }: { p: Proposal; product: string; sources: Source[]; asked: { fact: string; count: number; sample_count?: number }[] }) {
  const qc = useQueryClient();
  const notify = useToast();
  const preview = useQuery({ queryKey: ['preview', p.id], queryFn: () => api<any>(`/api/proposals/${p.id}/preview`) });
  const act = useMutation({
    mutationFn: (a: string) => api<any>(`/api/proposals/${p.id}/${a}`, { body: {} }),
    onSuccess: (r, a) => {
      notify(
        a === 'approve'
          ? 'Approved as a draft. Nothing changes for shoppers until you publish.'
          : a === 'hold'
            ? 'Held. It will not be published.'
            : a === 'revoke'
              ? r.release
                ? `Revoked. Release v${r.release} published to the local decision service without it.`
                : 'Approval withdrawn; back to review.'
              : 'Evidence requested from the product team. Tracked as an open task.',
      );
      void qc.invalidateQueries();
    },
    onError: (e: Error) => notify(e.message),
  });
  const g = groupOf(p);
  const cited = [...new Set(p.evidence.map((e) => e.source_id))].map((id) => sources.find((s) => s.id === id)).filter(Boolean) as Source[];
  const seen = asked.find((a: any) => a.fact === REQ_LABEL[p.requirement_key]) as { count: number; sample_count?: number } | undefined;
  const high = p.risk === 'high';

  return (
    <article className="ws-detail card" data-testid="proposal-detail" aria-labelledby="ws-q">
      <div className="eyebrow">{product} · {KIND_LABEL[p.kind]}</div>
      <h2 id="ws-q" className="ws-q">{questionFor(p.requirement_key, product)}</h2>
      <div className="ws-why">
        <b>Why it matters</b>
        <p>{WHY[p.requirement_key] ?? 'It changes what shoppers and their agents can be told about this product.'}</p>
        {seen && (seen.count + (seen.sample_count ?? 0)) > 0 && <span className="chip">Hit by {seen.sample_count ? `${seen.sample_count} sample requests` : ''}{seen.sample_count && seen.count ? ' + ' : ''}{seen.count ? `${seen.count} this session` : ''}</span>}
      </div>

      <h3>What Ridgeline already knows</h3>
      <div className="ws-sources">
        {cited.map((s) => (
          <figure key={s.id} className="ws-src">
            <figcaption>
              {SOURCE_TYPE[s.type] ?? s.type}: {s.title}
              {s.count > 1 ? ` (${s.count})` : ''}
              {s.redacted ? <span className="rl-fine"> · redacted</span> : null}
            </figcaption>
            {p.evidence.filter((e) => e.source_id === s.id).map((e, i) => <blockquote key={i}>“{e.quote}”</blockquote>)}
          </figure>
        ))}
      </div>

      <h3>Proposed answer</h3>
      <div className="ws-answer">
        <p>{p.statement}</p>
        {QUALIFICATIONS[p.requirement_key] && (
          <ul>{QUALIFICATIONS[p.requirement_key].map((q) => <li key={q}>{q}</li>)}</ul>
        )}
      </div>

      <div className="ws-actions">
        {g === 'published' ? (
          <button className="btn" onClick={() => act.mutate('revoke')} disabled={act.isPending}>Revoke (publishes a new release)</button>
        ) : g === 'approved' ? (
          <>
            <Badge label="Approved · awaiting publication" cls="b-clar" />
            <button className="btn" onClick={() => act.mutate('revoke')} disabled={act.isPending}>Withdraw approval</button>
          </>
        ) : (
          <>
            <button className="btn pri" onClick={() => act.mutate('approve')} disabled={high || act.isPending} aria-describedby={high ? 'risk-reason' : undefined} data-testid="approve">Approve</button>
            {p.status !== 'held' && <button className="btn" onClick={() => act.mutate('hold')} disabled={act.isPending}>Hold</button>}
            <button className="btn ghost" onClick={() => act.mutate('ask-expert')} disabled={act.isPending || p.expert_requested} data-testid="request-evidence">
              {p.expert_requested ? 'Evidence requested' : 'Request evidence'}
            </button>
          </>
        )}
      </div>
      {high && g !== 'published' && (
        <div className="risk" id="risk-reason" data-testid="risk-reason">Approval blocked · {p.risk_reason ?? 'High-risk claim.'}</div>
      )}
      {p.expert_requested && !p.published && (
        <div className="task" data-testid="evidence-task"><span className="task-dot" aria-hidden="true" />Task: evidence requested from Ridgeline’s product team · <b>awaiting response</b></div>
      )}

      <h3>What the shopper is told</h3>
      <div className="ws-preview" data-testid="preview">
        {preview.data?.rows.map((r: any) => (
          <div key={r.scenario_id} className="ws-pv-row">
            <div className="ws-pv">
              <div className="ws-pv-h">Now · release live · {r.scenario_label}</div>
              <p>{r.current.shopper_answer}</p>
            </div>
            <div className="ws-pv-arrow" aria-hidden="true">→</div>
            <div className="ws-pv after">
              <div className="ws-pv-h">{preview.data.direction === 'revoke' ? 'If revoked' : 'After publication'}</div>
              <p>{r.proposed.shopper_answer}</p>
            </div>
          </div>
        ))}
        {preview.data?.note && <p className="muted">{preview.data.note}</p>}
        <p className="rl-fine">The same answer reaches the shopper card and any agent that consults the service. Computed by the decision engine.</p>
      </div>
    </article>
  );
}

function RouteStatus({ release }: { release?: number }) {
  const rows: [string, string, string][] = [
    ['Decision service (MCP)', `Live locally · release v${release ?? '…'}`, 'live'],
    ['Product feed', 'Simulated · would carry the answer at the next feed sync', 'sim'],
    ['Page markup (JSON-LD)', 'Simulated · updates when the brand site republishes', 'sim'],
    ['ChatGPT app', 'Not connected · would call the same service if a host installs it', 'off'],
    ['PAP discovery', 'Local test only · see PAP lab', 'sim'],
  ];
  return (
    <div className="card" data-testid="routes">
      <h2>Where answers go</h2>
      {rows.map(([r, s, k]) => (
        <div className="conn" key={r}><span>{r}</span><span className={`route route-${k}`}>{s}</span></div>
      ))}
      <p className="rl-fine">Only the local decision service is real in this demo. External hosts refresh on their own schedules; nothing here updates instantly.</p>
    </div>
  );
}

function ReleaseHistory() {
  const releases = useQuery({ queryKey: ['releases'], queryFn: () => api<any[]>('/api/releases') });
  const audit = useQuery({ queryKey: ['audit'], queryFn: () => api<any[]>('/api/audit') });
  return (
    <div className="fold-body" data-testid="audit">
      <table className="ev-mini">
        <thead><tr><th>Release</th><th>Published</th><th>Note</th></tr></thead>
        <tbody>
          {(releases.data ?? []).map((r) => (
            <tr key={r.version}><td>v{r.version}</td><td>{new Date(r.created_at).toLocaleString()}</td><td>{r.note}</td></tr>
          ))}
        </tbody>
      </table>
      <h3 style={{ marginTop: 14 }}>Activity</h3>
      {(audit.data ?? []).slice(0, 10).map((a) => (
        <div className="small" key={a.id}>{new Date(a.at).toLocaleTimeString()} · v{a.release_version} · {a.message}</div>
      ))}
      <p className="rl-fine">Publishing updates the local decision service only. Product feeds, Merchant Center, page markup and assistant apps are external destinations that need connected adapters; none are connected in this demo.</p>
    </div>
  );
}

function DraftPanel({ sources, onCreated }: { sources: Source[]; onCreated: (id: string) => void }) {
  const [product, setProduct] = useState('RL-CG3L');
  const [picked, setPicked] = useState<string[]>([]);
  const state = useAppState().data;
  const qc = useQueryClient();
  const notify = useToast();
  const mine = sources.filter((s) => s.product_id === product);
  useEffect(() => {
    setPicked(mine.map((s) => s.id));
  }, [product, sources.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const draft = useMutation({
    mutationFn: () => api<any>('/api/sources/draft-proposals', { body: { product_id: product, source_ids: picked } }),
    onSuccess: (r) => {
      notify(`${r.created.length} proposal(s) drafted for review; ${r.rejected.length} rejected by guardrails.`);
      if (r.created[0]) onCreated(r.created[0].id);
      void qc.invalidateQueries({ queryKey: ['proposals'] });
      void qc.invalidateQueries({ queryKey: ['audit'] });
    },
    onError: (e: Error) => notify(e.message),
  });
  return (
    <div className="fold-body">
      <p className="muted small">
        {state?.llm.mock ? 'Mock mode: a scripted extractor drafts proposals.' : `${state?.llm.model} drafts proposals.`} Quotes must be verbatim; weakly supported claims are marked high risk and cannot be approved. Drafts always land in review.
      </p>
      <div className="field" style={{ marginBottom: 8 }}>
        <label htmlFor="draftProduct">Product</label>
        <select id="draftProduct" value={product} onChange={(e) => setProduct(e.target.value)}>
          <option value="RL-CG3L">Cairngorm 3L Shell</option>
          <option value="RL-MNP">Munro Packable</option>
        </select>
      </div>
      {mine.map((s) => (
        <label className="src src-pick" key={s.id}>
          <input type="checkbox" checked={picked.includes(s.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, s.id] : p.filter((x) => x !== s.id)))} />
          <span><b>{s.title}</b>{s.count > 1 ? ` (${s.count})` : ''}<div className="muted small">{s.body}</div></span>
        </label>
      ))}
      <button className="btn" style={{ marginTop: 10 }} disabled={!picked.length || draft.isPending} onClick={() => draft.mutate()}>
        {draft.isPending ? 'Drafting…' : 'Draft from sources'}
      </button>
      {draft.data?.rejected.length > 0 && (
        <div className="drafts">
          <b>Rejected by guardrails</b>
          {draft.data.rejected.map((r: any, i: number) => <div key={i} className="risk">{r.candidate.title}: {r.reason}</div>)}
        </div>
      )}
    </div>
  );
}
