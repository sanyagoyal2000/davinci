import { useState } from 'react';
import { callTool, type CardDetail, type ShopperContext, type ToolEvent } from '../api';
import { PRODUCT_IMAGE, REQ_PLAIN, STATUS_PLAIN, plainReason } from '../copy';
import { Badge } from '../ui';

/**
 * Ridgeline-branded card the shopper sees inside an AI assistant (React port of the MCP App
 * ui://ridgeline/decision-card). DaVinci is invisible here. Leads with the answer; detailed
 * requirement statuses and sources sit behind "Why this recommendation?" and "Evidence and limitations".
 */
export function ShopperCard({
  tool,
  fallback,
  onContext,
  onBuy,
}: {
  tool: ToolEvent;
  fallback?: boolean;
  onContext?: (c: ShopperContext) => void;
  onBuy: (seller: string, product: { id: string; name: string; size: string | null }) => void;
}) {
  const [ev, setEv] = useState(tool);
  const [editing, setEditing] = useState(false);
  const d = ev.detail as CardDetail;
  const s = d.summary;
  const res = ev.structured!;
  const hasFit = d.requirements.some((r) => r.key === 'layer');
  const showAsk = s.kind === 'ask' || (editing && hasFit);

  const rec = s.recommended;

  const buy = rec && (
    <div className="rl-buy" data-testid="rl-buy">
      <div className="rl-buy-t">
        Buy {rec.name}
        {rec.size ? `, size ${rec.size}` : ''}
      </div>
      <div className="rl-buy-row">
        <button className="btn brand" onClick={() => onBuy('Ridgeline (brand site)', rec)}>
          Ridgeline site
        </button>
        <button className="btn" onClick={() => onBuy('Authorized retailer', rec)}>
          Authorized retailer
        </button>
      </div>
      <div className="rl-fine">Demo links. No order is placed; stock and delivery are not verified.</div>
    </div>
  );

  if (fallback) {
    return (
      <article className="rl rl-text" data-testid="text-fallback" aria-label="Ridgeline answer, text version">
        <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{ev.text}</p>
        {buy}
      </article>
    );
  }

  return (
    <article className="rl" data-testid="decision-card" aria-label="Ridgeline product advice">
      <header className="rl-bar">
        <span className="rl-wm">RIDGELINE</span>
        <span className="rl-sub">Outdoor · product advice</span>
      </header>

      <div className="rl-answer" data-testid="rl-answer">
        <h3>{s.lead}</h3>
        {s.reason && <p>{s.reason}</p>}
        {s.tradeoff && <p className="rl-trade">{s.tradeoff}</p>}
      </div>

      <div className="rl-products">
        {d.evaluations.map((e) => {
          const isRec = rec?.id === e.id;
          const [label, cls] = isRec ? ['Best match', 'b-ok'] : STATUS_PLAIN[e.status];
          const nm = e.results.find((r) => r.status === 'not_met' && r.key !== 'budget') ?? e.results.find((r) => r.status === 'not_met');
          const note =
            e.status === 'verified_match'
              ? e.size
                ? `Size ${e.size} under the sample fit rule`
                : 'Matches the requirements checked'
              : e.status === 'needs_clarification'
                ? 'Right for the trip; size needs your measurement'
                : e.status === 'unverified'
                  ? `Unconfirmed: ${e.results.filter((r) => r.status === 'unknown').map((r) => r.label.toLowerCase()).join(', ')}`
                  : plainReason(nm?.reason ?? '');
          return (
            <div key={e.id} className={`rl-tile ${isRec || e.status === 'needs_clarification' ? 'sel' : ''}`} data-testid={`card-product-${e.id}`}>
              <div className="rl-img">
                {PRODUCT_IMAGE[e.id] ? <img src={PRODUCT_IMAGE[e.id]} alt={`${e.name} (illustration)`} width={120} height={150} /> : <div style={{ background: e.colour, width: '100%', height: '100%' }} />}
              </div>
              <div className="rl-meta">
                <div className="rl-name">{e.name}</div>
                <div className="rl-price">
                  £{e.price_gbp}
                  {e.weight_g ? <span className="rl-fine"> · {e.weight_g} g</span> : null}
                </div>
                <Badge label={label} cls={cls} />
                <div className="rl-note">{note}</div>
                {e.size && <b className="sr-only" data-testid="card-size">Size {e.size}</b>}
              </div>
            </div>
          );
        })}
      </div>

      {showAsk && <FitQuestion d={d} question={s.question} onResult={(r, ctx) => { setEv(r); setEditing(false); onContext?.(ctx); }} />}

      {s.kind === 'match' && !editing && (
        <div className="rl-rec" data-testid="rl-rec">
          <div className="rl-eyebrow">Recommended for you</div>
          <div className="rl-rec-name">
            {rec!.name}
            {rec!.size ? ` · Size ${rec!.size}` : ''}
          </div>
          {s.size_note && <p>{s.size_note}</p>}
          {s.size_note && <p className="rl-fine">Sample fit rule for this demo, based on garment measurements. It is not a validated sizing model.</p>}
          {hasFit && (
            <button className="linkish" onClick={() => setEditing(true)}>
              Change measurement or fit
            </button>
          )}
        </div>
      )}

      {s.kind === 'qualified' && (
        <div className="rl-qual" data-testid="rl-qual">
          <b>Not yet confirmed by Ridgeline:</b> {s.gaps.map((g) => g.toLowerCase()).join(', ')}.
          <div>Everything else above is confirmed. If this matters for your plans, check it with Ridgeline before buying.</div>
        </div>
      )}

      {s.kind === 'mismatch' && (
        <div className="rl-mis" data-testid="rl-mis">
          <b>No product is recommended for this request as stated.</b>
          <div>Change the budget, size or how you’ll use it, and the assistant will check again.</div>
          {hasFit && d.shopper_context.chest_measurement_cm !== undefined && !editing && (
            <button className="linkish" onClick={() => setEditing(true)}>Change measurement or fit</button>
          )}
        </div>
      )}

      {buy}

      <details className="rl-more">
        <summary>{rec ? 'Why this recommendation?' : s.kind === 'mismatch' ? 'Why no recommendation?' : 'How each option compares'}</summary>
        <div>
          {d.evaluations.map((e) => (
            <div key={e.id} className="rl-why">
              <div className="rl-why-t">{e.name}</div>
              {e.results.map((r) => (
                <div key={r.key} className="rl-row">
                  <span>
                    {r.label}
                    <span className="rl-fine"> · {plainReason(r.reason)}</span>
                  </span>
                  <Badge label={REQ_PLAIN[r.status][0]} cls={REQ_PLAIN[r.status][1]} />
                </div>
              ))}
            </div>
          ))}
          <p className="rl-fine">Ridgeline's catalog only, not a market-wide ranking.</p>
        </div>
      </details>
      <details className="rl-more">
        <summary>Evidence and limitations</summary>
        <div>
          <ul>
            {res.evidence.length ? (
              res.evidence.map((e) => (
                <li key={e.requirement}>
                  <b>{e.requirement}:</b> {plainReason(e.basis)} <span className="rl-fine">({e.source_ids.length} source{e.source_ids.length === 1 ? '' : 's'})</span>
                </li>
              ))
            ) : (
              <li>No supported conclusion yet.</li>
            )}
          </ul>
          {res.unknown_product_facts.length > 0 && <p>Not confirmed by the brand: {res.unknown_product_facts.join(', ')}.</p>}
          <p className="rl-fine">Brand-approved knowledge {res.knowledge_version}. Products, sources and retailers are fictional sample data.</p>
        </div>
      </details>
    </article>
  );
}

function FitQuestion({ d, question, onResult }: { d: CardDetail; question: string | null; onResult: (r: ToolEvent, c: ShopperContext) => void }) {
  const [chest, setChest] = useState(d.shopper_context.chest_measurement_cm?.toString() ?? '');
  const [fit, setFit] = useState<'regular' | 'roomy'>(d.shopper_context.preferred_fit ?? 'regular');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const check = async () => {
    const n = Number(chest);
    if (!chest || !Number.isFinite(n) || n < 70 || n > 140) return setErr('Enter a chest measurement between 70 and 140 cm.');
    setBusy(true);
    setErr('');
    const ctx: ShopperContext = { chest_measurement_cm: n, preferred_fit: fit, layer: 'thick_fleece' };
    try {
      const r = await callTool('evaluate_product_requirements', {
        ...(d.scenario ? { scenario_id: d.scenario.id } : {}),
        requirements: d.requirements,
        ...(d.product_ids.length === 1 ? { product_id: d.product_ids[0] } : {}),
        shopper_context: ctx,
      });
      if (r.ok && r.detail) onResult(r, ctx);
      else setErr("Ridgeline couldn't check that right now. Please try again.");
    } catch {
      setErr("Ridgeline couldn't check that right now. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="rl-ask" data-testid="rl-ask">
      <div className="rl-eyebrow">One question</div>
      <p className="rl-q">{question ?? 'What is your chest measurement, and do you prefer a regular or roomy fit?'}</p>
      <form className="rl-form" noValidate onSubmit={(e) => { e.preventDefault(); void check(); }}>
        <div className="field">
          <label htmlFor="hChest">Chest (cm)</label>
          <input id="hChest" type="number" inputMode="decimal" min={70} max={140} step={0.1} placeholder="e.g. 96" value={chest} onChange={(e) => { setChest(e.target.value); setErr(''); }} />
        </div>
        <div className="field">
          <label htmlFor="hFit">Preferred fit</label>
          <select id="hFit" value={fit} onChange={(e) => setFit(e.target.value as 'regular' | 'roomy')}>
            <option value="regular">Regular</option>
            <option value="roomy">Roomy</option>
          </select>
        </div>
        <button className="btn brand" disabled={busy}>{busy ? 'Checking…' : 'Check my size'}</button>
      </form>
      <div id="hErr" className="err" role="alert" aria-live="assertive">{err}</div>
      <div className="rl-fine">Used only to apply Ridgeline's sample fit rule for this demo.</div>
    </div>
  );
}
