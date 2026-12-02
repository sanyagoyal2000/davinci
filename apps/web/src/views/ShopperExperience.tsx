import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, callTool, type HostRequest, type Scenario, type ShopperContext, type ToolEvent } from '../api';
import { useAppState, useJourney } from '../App';
import { ShopperCard } from '../components/ShopperCard';
import { useHandoff } from '../ui';

interface Msg {
  role: 'user' | 'assistant';
  text: string;
}

function chipsFor(kind?: string) {
  const base = ['Actually my budget is £150', 'I prefer a roomy fit', 'It’s only for light rain'];
  return kind === 'ask' ? ['My chest is 96 cm, regular fit', ...base] : base;
}

export function ShopperExperience({ scenarioId, setScenarioId, scenarios }: { scenarioId: string; setScenarioId: (s: string) => void; scenarios: Scenario[] }) {
  const [fallback, setFallback] = useState(false);
  const state = useAppState().data;
  const journey = useJourney(scenarioId).data;
  const sc = scenarios.find((s) => s.id === scenarioId);
  const qc = useQueryClient();
  const handoff = useHandoff();

  // The live answer: a real MCP call for the current journey (need + any changes the shopper made).
  const jkey = JSON.stringify(journey ?? null);
  const live = useQuery({
    queryKey: ['live-card', scenarioId, state?.release.version, jkey],
    enabled: !!journey && !!state,
    queryFn: () =>
      callTool('evaluate_product_requirements', {
        ...(journey!.changed ? {} : { scenario_id: scenarioId }),
        requirements: journey!.requirements,
        ...(Object.keys(journey!.shopper_context).length ? { shopper_context: journey!.shopper_context } : {}),
      }),
  });

  const [chat, setChat] = useState<Msg[]>([]);
  const [chips, setChips] = useState<string[] | null>(null);
  useEffect(() => {
    setChat([]);
    setChips(null);
  }, [scenarioId]);

  const saveJourney = async (body: { requirements?: HostRequest['requirements']; shopper_context?: ShopperContext }) => {
    await api('/api/journey', { method: 'PUT', body: { scenario_id: scenarioId, ...body } });
    await qc.invalidateQueries({ queryKey: ['journey'] });
    void qc.invalidateQueries({ queryKey: ['state'] });
    void qc.invalidateQueries({ queryKey: ['agent-view'] });
  };
  const buy = (seller: string, p: { id: string; name: string; size: string | null }) => {
    void api('/api/handoffs', { body: { seller, product_id: p.id, size: p.size } }).then(() => qc.invalidateQueries({ queryKey: ['impact'] }));
    handoff(seller, `${p.name}${p.size ? ` · size ${p.size}` : ''}`);
  };

  const send = useMutation({
    mutationFn: (message: string) =>
      api<{ reply: string; tools: ToolEvent[]; suggestions: string[]; request: HostRequest | null }>('/api/host/chat', {
        body: {
          history: [...(sc ? [{ role: 'user', text: sc.need_text }] : []), ...chat.map((m) => ({ role: m.role, text: m.text }))].filter((m) => m.text),
          message,
          request: journey ? { requirements: journey.requirements, shopper_context: journey.shopper_context } : null,
        },
      }),
    onSuccess: async (r) => {
      setChat((c) => [...c, { role: 'assistant', text: r.reply }]);
      setChips(r.suggestions);
      if (r.request && JSON.stringify(r.request) !== JSON.stringify({ requirements: journey?.requirements, shopper_context: journey?.shopper_context })) {
        await saveJourney({ requirements: r.request.requirements, shopper_context: r.request.shopper_context as ShopperContext });
      }
    },
    onError: () => setChat((c) => [...c, { role: 'assistant', text: 'Sorry, I couldn’t reach Ridgeline just now. Please try again.' }]),
  });
  const [draft, setDraft] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void endRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [chat.length]);
  const submit = (m: string) => {
    const text = m.trim();
    if (!text || send.isPending) return;
    setChat((c) => [...c, { role: 'user', text }]);
    setDraft('');
    send.mutate(text);
  };
  const card = live.data;

  return (
    <section className="shop" aria-label="Shopper view">
      <div className="view-bar">
        <label className="need-pick">
          <span>Example need</span>
          <select value={scenarioId} onChange={(e) => setScenarioId(e.target.value)} data-testid="need-select">
            {scenarios.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </label>
        <div className="seg seg-sm" role="group" aria-label="How the assistant shows Ridgeline's answer">
          <button className={!fallback ? 'on' : ''} aria-pressed={!fallback} onClick={() => setFallback(false)}>Card</button>
          <button className={fallback ? 'on' : ''} aria-pressed={fallback} onClick={() => setFallback(true)}>Text only</button>
        </div>
      </div>

      <div className="assistant">
        <div className="assistant-top">
          <span className="assistant-name"><span className="assistant-dot" aria-hidden="true" />AI assistant</span>
          <span className="muted small">Ridgeline app</span>
        </div>
        <div className="convo" aria-live="polite">
          {sc && <div className="bub-u">{sc.need_text}</div>}
          <div className="bub-a"><div className="av" aria-hidden="true">AI</div><div>I asked Ridgeline about this.</div></div>
          {chat.map((m, i) =>
            m.role === 'user' ? (
              <div key={i} className="bub-u">{m.text}</div>
            ) : (
              <div key={i} className="bub-a"><div className="av" aria-hidden="true">AI</div><div data-testid="assistant-reply">{m.text}</div></div>
            ),
          )}
          {send.isPending && <div className="bub-a"><div className="av" aria-hidden="true">AI</div><div className="muted">Checking with Ridgeline…</div></div>}
          {card?.ok && card.detail ? (
            <ShopperCard key={`${jkey}-${state?.release.version}`} tool={card} fallback={fallback} onContext={(c) => void saveJourney({ shopper_context: c })} onBuy={buy} />
          ) : card ? (
            <div className="callout">Ridgeline couldn’t be reached for this request.</div>
          ) : (
            <div className="muted small">Loading Ridgeline’s answer…</div>
          )}
          <div ref={endRef} />
        </div>
        <div className="chips" aria-label="Suggested replies">
          {(chips ?? chipsFor(card?.detail?.summary.kind)).map((c) => (
            <button key={c} className="chip-btn" onClick={() => submit(c)} disabled={send.isPending}>{c}</button>
          ))}
        </div>
        <form className="composer-form" onSubmit={(e) => { e.preventDefault(); submit(draft); }}>
          <label htmlFor="composer" className="sr-only">Message the assistant</label>
          <input id="composer" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Change budget, size, fit or use" />
          <button className="btn pri" disabled={send.isPending || !draft.trim()}>Send</button>
        </form>
      </div>

      <details className="presenter">
        <summary>How this journey starts</summary>
        <ul>
          <li>Product feeds and public product pages make Ridgeline a candidate when a shopper describes a need.</li>
          <li>Where the host supports it, a callable brand service adds deeper evaluation: requirements, one clarifying question and a sized answer.</li>
          <li>In this demo the assistant’s connection to Ridgeline’s service is <b>assumed</b>. No assistant discovers it automatically, and no business-profile field for it is implied.</li>
        </ul>
      </details>
    </section>
  );
}
