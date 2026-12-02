import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, callTool, type HostRequest, type ShopperContext, type ToolEvent } from '../api';
import { useAppState, useScenarios } from '../App';
import { ShopperCard } from '../components/ShopperCard';
import { useHandoff, useToast } from '../ui';

interface Msg {
  role: 'user' | 'assistant';
  text: string;
  tool?: ToolEvent;
}

function defaultChips(kind?: string) {
  const base = ['Actually my budget is £150', 'I prefer a roomy fit', 'It’s only for light rain'];
  return kind === 'ask' ? ['My chest is 96 cm, regular fit', ...base] : base;
}

export function ShopperExperience({ scenarioId, openWorkspace }: { scenarioId: string; openWorkspace: () => void }) {
  const [fallback, setFallback] = useState(false);
  const state = useAppState().data;
  const scenarios = useScenarios().data ?? [];
  const sc = scenarios.find((s) => s.id === scenarioId);
  const qc = useQueryClient();
  const notify = useToast();
  const handoff = useHandoff();
  const ctx = state?.shopper_context ?? {};

  // Opening turn: the assistant consults Ridgeline (a real MCP tool call) for the selected need.
  const opening = useQuery({
    queryKey: ['replay', scenarioId, state?.release.version, JSON.stringify(ctx)],
    queryFn: () => callTool('evaluate_product_requirements', { scenario_id: scenarioId, ...(Object.keys(ctx).length ? { shopper_context: ctx } : {}) }),
    enabled: !!state,
  });
  const [chat, setChat] = useState<Msg[]>([]);
  const [chips, setChips] = useState<string[] | null>(null);
  const [request, setRequest] = useState<HostRequest | null>(null);
  useEffect(() => {
    setChat([]);
    setChips(null);
    setRequest(null);
  }, [scenarioId, state?.release.version]);

  const open = opening.data;
  const current: HostRequest | null =
    request ?? (open?.detail ? { requirements: open.detail.requirements, shopper_context: open.detail.shopper_context ?? {} } : null);

  const saveCtx = async (c: ShopperContext) => {
    await api('/api/shopper-context', { method: 'PUT', body: c });
    void qc.invalidateQueries({ queryKey: ['state'] });
    void qc.invalidateQueries({ queryKey: ['evaluate'] });
    void qc.invalidateQueries({ queryKey: ['impact'] });
  };
  const buy = (seller: string, p: { id: string; name: string; size: string | null }) => {
    void api('/api/handoffs', { body: { seller, product_id: p.id, size: p.size } }).then(() => qc.invalidateQueries({ queryKey: ['impact'] }));
    handoff(seller, `${p.name}${p.size ? ` · size ${p.size}` : ''}`);
  };

  const send = useMutation({
    mutationFn: (message: string) =>
      api<{ reply: string; tools: ToolEvent[]; suggestions: string[]; request: HostRequest | null }>('/api/host/chat', {
        body: {
          history: [
            ...(sc ? [{ role: 'user', text: sc.need_text }] : []),
            ...(open?.detail ? [{ role: 'assistant', text: open.detail.summary.lead }] : []),
            ...chat.map((m) => ({ role: m.role, text: m.text })),
          ].filter((m) => m.text),
          message,
          request: current,
        },
      }),
    onSuccess: (r) => {
      const tool = [...r.tools].reverse().find((t) => t.ok && t.detail);
      setChat((c) => [...c, { role: 'assistant', text: r.reply, tool }]);
      setChips(r.suggestions);
      if (r.request) setRequest(r.request);
      void qc.invalidateQueries({ queryKey: ['impact'] });
    },
    onError: () => setChat((c) => [...c, { role: 'assistant', text: 'Sorry — I couldn’t reach Ridgeline just now. Please try again.' }]),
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
  const lastKind = [...chat].reverse().find((m) => m.tool?.detail)?.tool?.detail?.summary.kind ?? open?.detail?.summary.kind;
  const gaps = open?.detail?.summary.gaps ?? [];

  return (
    <section className="shop" aria-labelledby="shop-h1">
      <div className="shop-head">
        <div className="eyebrow">SHOPPER EXPERIENCE</div>
        <h1 id="shop-h1">A shopper asks their AI assistant for help</h1>
        <p className="sub">What the shopper sees. DaVinci works behind Ridgeline and is invisible to the shopper.</p>
      </div>

      <div className="assistant">
        <div className="assistant-top">
          <span className="assistant-name"><span className="assistant-dot" aria-hidden="true" />AI assistant <span className="muted small" style={{ fontWeight: 400 }}>· Ridgeline app connected</span></span>
          <div className="seg seg-sm" role="group" aria-label="How the assistant shows Ridgeline's answer">
            <button className={!fallback ? 'on' : ''} aria-pressed={!fallback} onClick={() => setFallback(false)}>Interactive card</button>
            <button className={fallback ? 'on' : ''} aria-pressed={fallback} onClick={() => setFallback(true)}>Text only</button>
          </div>
        </div>
        <div className="convo" aria-live="polite">
          {sc && <div className="bub-u">{sc.need_text}</div>}
          {open && (
            <>
              <div className="bub-a"><div className="av" aria-hidden="true">AI</div><div>I checked Ridgeline’s range for this.</div></div>
              {open.ok && open.detail ? (
                <ShopperCard key={`${scenarioId}-${state?.release.version}-${JSON.stringify(ctx)}`} tool={open} fallback={fallback} onContext={(c) => { void saveCtx(c); notify('Measurement shared with Ridgeline for this check.'); }} onBuy={buy} />
              ) : (
                <div className="callout">Ridgeline couldn’t be reached for this request.</div>
              )}
            </>
          )}
          {chat.map((m, i) =>
            m.role === 'user' ? (
              <div key={i} className="bub-u">{m.text}</div>
            ) : (
              <div key={i}>
                <div className="bub-a"><div className="av" aria-hidden="true">AI</div><div data-testid="assistant-reply">{m.text}</div></div>
                {m.tool?.detail && <ShopperCard tool={m.tool} fallback={fallback} onBuy={buy} />}
              </div>
            ),
          )}
          {send.isPending && (
            <div className="bub-a"><div className="av" aria-hidden="true">AI</div><div className="muted">Checking with Ridgeline…</div></div>
          )}
          <div ref={endRef} />
        </div>
        <div className="chips" aria-label="Suggested replies">
          {(chips ?? defaultChips(lastKind)).map((c) => (
            <button key={c} className="chip-btn" onClick={() => submit(c)} disabled={send.isPending}>{c}</button>
          ))}
        </div>
        <form className="composer-form" onSubmit={(e) => { e.preventDefault(); submit(draft); }}>
          <label htmlFor="composer" className="sr-only">Message the assistant</label>
          <input id="composer" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={state?.llm.mock ? 'Change budget, measurement, fit or use — or pick a suggestion' : 'Message the assistant'} />
          <button className="btn pri" disabled={send.isPending || !draft.trim()}>Send</button>
        </form>
        {state?.llm.mock && <div className="mock-note">Mock assistant: understands budget, chest measurement, fit and intended-use changes only. Every answer comes from the Ridgeline service.</div>}
      </div>

      {gaps.length > 0 && (
        <div className="shell-note">
          <span><b>Brand task created:</b> “{gaps.join(', ')}” is unconfirmed, so the shopper got a qualified answer.</span>
          <button className="btn small" onClick={openWorkspace}>Resolve it in the brand workspace →</button>
        </div>
      )}
    </section>
  );
}
