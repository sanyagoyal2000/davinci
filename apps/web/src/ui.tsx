import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import type { ProductStatus, ReqStatus } from './api';

export const STATUS: Record<ProductStatus, [string, string]> = {
  verified_match: ['Verified match', 'b-ok'],
  needs_clarification: ['Needs clarification', 'b-clar'],
  unverified: ['Unverified', 'b-unk'],
  not_suitable: ['Not suitable', 'b-no'],
};
export const REQ: Record<ReqStatus, [string, string]> = {
  met: ['Met', 'b-ok'],
  needs_shopper_input: ['Needs shopper input', 'b-clar'],
  unknown: ['Unknown', 'b-unk'],
  not_met: ['Not met', 'b-no'],
};

export function Badge({ label, cls }: { label: string; cls: string }) {
  return (
    <span className={`badge ${cls}`}>
      <span className="dot" />
      {label}
    </span>
  );
}
export const StatusBadge = ({ s }: { s: ProductStatus }) => <Badge label={STATUS[s][0]} cls={STATUS[s][1]} />;
export const ReqBadge = ({ s }: { s: ReqStatus }) => <Badge label={REQ[s][0]} cls={REQ[s][1]} />;

/** Port of the reference JSON syntax highlighter. Escapes before highlighting. */
export function Json({ value, id }: { value: unknown; id?: string }) {
  const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
  const html = esc(JSON.stringify(value, null, 2) ?? 'null').replace(/("(?:[^"\\]|\\.)*")(\s*:)?|\b(\d+(?:\.\d+)?)\b/g, (_m, s, c, n) =>
    s ? (c ? `<span class="jk">${s}</span>${c}` : `<span class="js">${s}</span>`) : `<span class="jn">${n}</span>`,
  );
  return <pre className="json" id={id} data-testid={id} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function Jacket({ col }: { col: string }) {
  return (
    <svg width="54" height="62" viewBox="0 0 54 62" aria-hidden="true">
      <path d="M18 4c3-3 15-3 18 0l3 7 11 6v37c0 3-2 5-5 5H9c-3 0-5-2-5-5V17l11-6z" fill={col} />
      <path d="M27 10v49" stroke="rgba(255,255,255,.45)" strokeWidth="1.5" />
      <path d="M19 5c2 5 14 5 16 0" stroke="rgba(255,255,255,.35)" strokeWidth="2" fill="none" />
    </svg>
  );
}

export function ScreenFor({ children }: { children: ReactNode }) {
  return <div className="screen-for">Screen for: {children}</div>;
}

// ---------- Toasts ----------
const ToastCtx = createContext<(msg: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState('');
  const [show, setShow] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const notify = useCallback((m: string) => {
    setMsg(m);
    setShow(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setShow(false), 3800);
  }, []);
  return (
    <ToastCtx.Provider value={notify}>
      {children}
      <div className={`toast ${show ? 'show' : ''}`} role="status" aria-live="polite" data-testid="toast">
        {msg}
      </div>
    </ToastCtx.Provider>
  );
}

// ---------- Demo purchase handoff dialog ----------
const HandoffCtx = createContext<(seller: string, product: string | null) => void>(() => {});
export const useHandoff = () => useContext(HandoffCtx);

export function HandoffProvider({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [info, setInfo] = useState<{ seller: string; product: string | null }>({ seller: '', product: null });
  const open = useCallback((seller: string, product: string | null) => {
    setInfo({ seller, product });
    ref.current?.showModal();
  }, []);
  return (
    <HandoffCtx.Provider value={open}>
      {children}
      <dialog ref={ref} aria-labelledby="handoff-title">
        <form method="dialog">
          <button className="dialog-close" aria-label="Close">
            ×
          </button>
        </form>
        <div className="eyebrow">DEMO PURCHASE HANDOFF</div>
        <h2 id="handoff-title">{info.seller}</h2>
        <p>{info.product ?? 'No verified product selected. Review the unresolved requirements before buying.'}</p>
        <div className="callout">No order is placed. Price is sample data; stock and delivery are not connected.</div>
        <p className="small muted">A production integration would open the correct authorized seller/product page.</p>
        <form method="dialog">
          <button className="btn pri">Return to the conversation</button>
        </form>
      </dialog>
    </HandoffCtx.Provider>
  );
}
