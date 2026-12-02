import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type AppState, type Requirement, type Scenario, type ShopperContext } from './api';
import { useToast } from './ui';
import { ShopperExperience } from './views/ShopperExperience';
import { AgentView } from './views/AgentView';
import { BrandWorkspace } from './views/BrandWorkspace';
import { TechnicalDrawer } from './components/TechnicalDrawer';
import { StoryBar, type StoryControls } from './components/StoryBar';

export type View = 'shopper' | 'agent' | 'brand';
const TABS: [View, string][] = [
  ['shopper', 'Shopper'],
  ['agent', 'Agent'],
  ['brand', 'Brand workspace'],
];

export interface Journey {
  scenario_id: string;
  requirements: Requirement[];
  changed: boolean;
  shopper_context: ShopperContext;
}

export function useAppState() {
  return useQuery({ queryKey: ['state'], queryFn: () => api<AppState>('/api/state') });
}
export function useScenarios() {
  return useQuery({ queryKey: ['scenarios'], queryFn: () => api<Scenario[]>('/api/scenarios'), staleTime: Infinity });
}
export function useJourney(scenarioId: string) {
  return useQuery({ queryKey: ['journey', scenarioId], queryFn: () => api<Journey>(`/api/journey?scenario_id=${scenarioId}`) });
}

const fromHash = (): View => {
  const h = location.hash.slice(1) as View;
  return TABS.some(([k]) => k === h) ? h : 'shopper';
};

export function App() {
  const [view, setView] = useState<View>(fromHash);
  const [scenarioId, setScenarioId] = useState('s1');
  const [wsSel, setWsSel] = useState('kp-cg-helmet');
  const [wsTab, setWsTab] = useState<'questions' | 'results'>('questions');
  const [drawer, setDrawer] = useState(false);
  const [story, setStory] = useState(false);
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
  const reset = async () => {
    await api('/api/demo/reset', { body: {} });
    setScenarioId('s1');
    setWsSel('kp-cg-helmet');
    setWsTab('questions');
    setEpoch((e) => e + 1);
    await qc.invalidateQueries();
  };

  const controls: StoryControls = { go, setScenarioId, setWsSel, setWsTab, reset, refresh: () => qc.invalidateQueries() };
  const s = state.data;

  return (
    <div className={story ? 'with-story' : ''}>
      <header className="top">
        <div className="logo">DaVinci Commerce</div>
        <nav className="tabs" aria-label="Views">
          {TABS.map(([k, label]) => (
            <button key={k} className={`tab ${view === k ? 'on' : ''}`} aria-current={view === k ? 'page' : undefined} onClick={() => go(k)}>
              {label}
            </button>
          ))}
        </nav>
        <div className="top-right">
          <span className="sim">Illustrative demo · fictional data</span>
          <button className="tech-btn story-btn" onClick={() => setStory(true)} disabled={story} data-testid="run-story">
            ▶ Run the story
          </button>
          <details className="demo-menu">
            <summary className="tech-btn" aria-label="Demo options">Demo ▾</summary>
            <div className="demo-pop" role="menu">
              <div className="demo-pop-k">Example need</div>
              {scenarios.map((x) => (
                <button key={x.id} role="menuitemradio" aria-checked={x.id === scenarioId} className={`demo-opt ${x.id === scenarioId ? 'on' : ''}`} onClick={() => setScenarioId(x.id)}>
                  {x.label}
                </button>
              ))}
              <hr />
              <button className="demo-opt" onClick={() => void reset().then(() => notify('Demo reset to the seed state (release v1).'))} data-testid="reset">
                Reset demo
              </button>
              <button className="demo-opt" onClick={() => setDrawer(true)} data-testid="open-tech">
                PAP lab &amp; inspectors
              </button>
              <div className="demo-pop-f">Release v{s?.release.version ?? '…'}{s?.pending_changes.length ? ` · ${s.pending_changes.length} approved, unpublished` : ''}</div>
            </div>
          </details>
        </div>
      </header>

      <main key={epoch}>
        {state.isError && <div className="callout" role="alert">Cannot reach the decision service. Is the server running on port 8787?</div>}
        {view === 'shopper' && <ShopperExperience scenarioId={scenarioId} setScenarioId={setScenarioId} scenarios={scenarios} />}
        {view === 'agent' && <AgentView scenarioId={scenarioId} setScenarioId={setScenarioId} scenarios={scenarios} />}
        {view === 'brand' && <BrandWorkspace sel={wsSel} setSel={setWsSel} tab={wsTab} setTab={setWsTab} />}

        <details className="about">
          <summary>Method and limitations</summary>
          <ul>
            <li>Ridgeline Outdoor, its products, sources, retailers and request counts are fictional. Product images are illustrations made for this demo.</li>
            <li>A rule engine decides suitability from brand-approved, published knowledge only. Language models never decide suitability.</li>
            <li>Sizes come from a sample fit rule over garment measurements; it is not a validated sizing model.</li>
            <li>The assistant’s connection to Ridgeline is assumed for the demo. Feeds, page markup, assistant apps and PAP routes are simulated or local tests; external hosts refresh on their own schedules.</li>
            <li>Results are local counts from sample journeys, not evidence of revenue, conversion, recommendation share or any consumer assistant’s behaviour. Purchase buttons are demo handoffs; no order is placed.</li>
          </ul>
        </details>
      </main>
      <TechnicalDrawer open={drawer} onClose={() => setDrawer(false)} scenarioId={scenarioId} setScenarioId={setScenarioId} />
      {story && <StoryBar controls={controls} onExit={() => setStory(false)} />}
      <span className="sr-only" aria-live="polite">{view}</span>
    </div>
  );
}
