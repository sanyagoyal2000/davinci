import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type AppState, type Scenario } from './api';
import { useToast } from './ui';
import { ShopperExperience } from './views/ShopperExperience';
import { BrandWorkspace } from './views/BrandWorkspace';
import { BusinessImpact } from './views/BusinessImpact';
import { TechnicalDrawer } from './components/TechnicalDrawer';

export type View = 'shopper' | 'brand' | 'impact';
const TABS: [View, string][] = [
  ['shopper', 'Shopper experience'],
  ['brand', 'Brand workspace'],
  ['impact', 'Business impact'],
];

export function useAppState() {
  return useQuery({ queryKey: ['state'], queryFn: () => api<AppState>('/api/state') });
}
export function useScenarios() {
  return useQuery({ queryKey: ['scenarios'], queryFn: () => api<Scenario[]>('/api/scenarios'), staleTime: Infinity });
}

const fromHash = (): View => {
  const h = location.hash.slice(1) as View;
  return TABS.some(([k]) => k === h) ? h : 'shopper';
};

export function App() {
  const [view, setView] = useState<View>(fromHash);
  const [scenarioId, setScenarioId] = useState('s1');
  const [wsSel, setWsSel] = useState('kp-cg-layer');
  const [drawer, setDrawer] = useState(false);
  const [busy, setBusy] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const state = useAppState();
  const scenarios = useScenarios().data ?? [];
  const qc = useQueryClient();
  const notify = useToast();

  useEffect(() => {
    const onHash = () => setView(fromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const go = (v: View) => {
    setView(v);
    history.replaceState(null, '', `#${v}`);
    window.scrollTo?.({ top: 0 });
  };

  /** Presentation shortcuts. Each starts from the seed so the interview is repeatable. */
  const jump = async (target: 'start' | 'approved' | 'published' | 'measured') => {
    setBusy(true);
    try {
      await api('/api/demo/reset', { body: {} });
      if (target !== 'start') await api('/api/proposals/kp-cg-layer/approve', { body: {} });
      if (target === 'published' || target === 'measured') await api('/api/releases/publish', { body: {} });
      if (target === 'measured') await api('/api/shopper-context', { method: 'PUT', body: { chest_measurement_cm: 96, preferred_fit: 'regular', layer: 'thick_fleece' } });
      setScenarioId('s1');
      setWsSel('kp-cg-layer');
      setEpoch((e) => e + 1);
      if (target === 'start') go('shopper');
      await qc.invalidateQueries();
      notify(
        { start: 'Reset to the interview start: layering guidance not yet published.', approved: 'Layering guidance approved but not published: shoppers still see the old answer.', published: 'Layering guidance published to the local decision service.', measured: 'Guidance published and the shopper’s measurement shared.' }[target],
      );
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const s = state.data;
  const sc = scenarios.find((x) => x.id === scenarioId);
  return (
    <>
      <header className="top">
        <div className="logo">
          DaVinci Commerce<span>Decision service</span>
        </div>
        <nav className="tabs" aria-label="Views">
          {TABS.map(([k, label]) => (
            <button key={k} className={`tab ${view === k ? 'on' : ''}`} aria-current={view === k ? 'page' : undefined} onClick={() => go(k)}>
              {label}
            </button>
          ))}
        </nav>
        <div className="top-right">
          <span className="sim">Illustrative pilot · fictional data</span>
          {s?.llm.mock && (
            <span className="sim badge-mock" data-testid="mock-badge" title="No LLM API key configured: assistant, agent and drafting use bounded deterministic scripts">
              Mock LLM mode
            </span>
          )}
          <button className="tech-btn" onClick={() => setDrawer(true)} data-testid="open-tech">Technical details</button>
        </div>
      </header>

      <details className="democtl">
        <summary>
          <span className="democtl-t">Demo controls</span>
          <span className="democtl-s">
            {sc?.label ?? '…'} · <span data-testid="release-label">release v{s?.release.version ?? '…'}</span>
            {s?.pending_changes.length ? ` · ${s.pending_changes.length} approved, unpublished` : ''}
          </span>
        </summary>
        <div className="democtl-body">
          <div className="democtl-group">
            <span className="democtl-k" id="sc-k">Shopper need</span>
            <div className="seg" role="group" aria-labelledby="sc-k">
              {scenarios.map((x) => (
                <button key={x.id} className={x.id === scenarioId ? 'on' : ''} aria-pressed={x.id === scenarioId} onClick={() => setScenarioId(x.id)}>
                  {x.label}
                  {x.eligibility === 'negative' ? ' (should be declined)' : ''}
                </button>
              ))}
            </div>
          </div>
          <div className="democtl-group">
            <span className="democtl-k">Jump to</span>
            <div className="democtl-btns">
              <button className="btn small" disabled={busy} onClick={() => jump('start')} data-testid="reset">Interview start (reset)</button>
              <button className="btn small" disabled={busy} onClick={() => jump('approved')}>Guidance approved, not published</button>
              <button className="btn small" disabled={busy} onClick={() => jump('published')}>Guidance published</button>
              <button className="btn small" disabled={busy} onClick={() => jump('measured')}>Shopper measurement shared</button>
            </div>
          </div>
        </div>
      </details>

      <main key={epoch}>
        {state.isError && <div className="callout" role="alert">Cannot reach the decision service. Is the server running on port 8787?</div>}
        {view === 'shopper' && <ShopperExperience scenarioId={scenarioId} openWorkspace={() => { setWsSel(scenarioId === 's3' ? 'kp-cg-alpine' : 'kp-cg-layer'); go('brand'); }} />}
        {view === 'brand' && <BrandWorkspace sel={wsSel} setSel={setWsSel} />}
        {view === 'impact' && <BusinessImpact scenarioId={scenarioId} />}

        <details className="about">
          <summary>About this demo · method and limitations</summary>
          <ul>
            <li>Ridgeline Outdoor, its products, sources, retailers and shoppers are fictional. Product images are illustrations made for this demo.</li>
            <li>A deterministic rule engine decides suitability from brand-approved, published knowledge only. Language models draft proposals, play agents and shoppers, and run the assistant; they never decide suitability.</li>
            <li>Sizes come from a sample fit rule over garment measurements. It is not a validated sizing model.</li>
            <li>Publishing updates the local decision service. External destinations (product feeds, Merchant Center, page markup, assistant apps) require connected adapters, and none are connected.</li>
            <li>Counts come from three sample scenarios and local runs. They are not evidence of revenue, conversion, recommendation share or the behaviour of any consumer assistant.</li>
            <li>Purchase buttons are demo handoffs; no order is placed. Stock and delivery are not verified.</li>
          </ul>
        </details>
      </main>
      <TechnicalDrawer open={drawer} onClose={() => setDrawer(false)} scenarioId={scenarioId} setScenarioId={setScenarioId} />
    </>
  );
}
