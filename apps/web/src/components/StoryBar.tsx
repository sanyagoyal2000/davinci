import { useEffect, useState } from 'react';
import { api } from '../api';
import type { View } from '../App';

export interface StoryControls {
  go: (v: View) => void;
  setScenarioId: (s: string) => void;
  setWsSel: (id: string) => void;
  setWsTab: (t: 'questions' | 'results') => void;
  reset: () => Promise<void>;
  refresh: () => Promise<unknown> | void;
}

interface Step {
  title: string;
  text: string;
  /** Performs real UI/API state changes; no animation. */
  run: (c: StoryControls) => Promise<void>;
}

const STEPS: Step[] = [
  {
    title: 'A shopper describes a need',
    text: 'Ridgeline’s card shows the candidates and asks one question that decides the size.',
    run: async (c) => {
      await c.reset();
      c.setScenarioId('s1');
      c.go('shopper');
    },
  },
  {
    title: 'The shopper answers',
    text: 'Chest 96 cm, regular fit. The answer is computed from the garment chart: size L, with the reason and the trade-off.',
    run: async (c) => {
      await api('/api/journey', { method: 'PUT', body: { scenario_id: 's1', shopper_context: { chest_measurement_cm: 96, preferred_fit: 'regular', layer: 'thick_fleece' } } });
      await c.refresh();
    },
  },
  {
    title: 'Their agent gets the same answer',
    text: 'The same decision, structured for a personal agent: candidates, requirements, one clarification, result and purchase options.',
    run: async (c) => c.go('agent'),
  },
  {
    title: 'An unanswered question reaches the brand',
    text: 'Scramblers ask whether the Cairngorm’s hood fits over a climbing helmet. Ridgeline already has the evidence.',
    run: async (c) => {
      c.setWsTab('questions');
      c.setWsSel('kp-cg-helmet');
      c.go('brand');
    },
  },
  {
    title: 'Approve: a draft, not yet live',
    text: 'Approval alone changes nothing for shoppers or agents.',
    run: async (c) => {
      await api('/api/proposals/kp-cg-helmet/approve', { body: {} });
      await c.refresh();
    },
  },
  {
    title: 'Publish a new version',
    text: 'The local decision service now uses the answer for every request.',
    run: async (c) => {
      await api('/api/releases/publish', { body: {} });
      await c.refresh();
    },
  },
  {
    title: 'The scrambler now gets an answer',
    text: 'The helmet question is answered in the shopper’s card…',
    run: async (c) => {
      c.setScenarioId('s4');
      c.go('shopper');
    },
  },
  {
    title: '…and in the agent’s result',
    text: 'One brand answer improves the decision for people and their agents.',
    run: async (c) => c.go('agent'),
  },
];

export function StoryBar({ controls, onExit }: { controls: StoryControls; onExit: () => void }) {
  const [i, setI] = useState(0);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState('');
  const runStep = async (n: number) => {
    setBusy(true);
    setErr('');
    try {
      await STEPS[n].run(controls);
      setI(n);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void runStep(0);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const last = i === STEPS.length - 1;
  return (
    <div className="story" role="region" aria-label="Run the story" data-testid="story">
      <div className="story-step">
        Step {i + 1} of {STEPS.length}
      </div>
      <div className="story-text" aria-live="polite">
        <b>{STEPS[i].title}.</b> {STEPS[i].text}
        {err && <span className="risk"> {err}</span>}
      </div>
      <div className="story-btns">
        <button className="btn pri" disabled={busy} onClick={() => (last ? onExit() : void runStep(i + 1))} data-testid="story-next">
          {last ? 'Finish' : 'Next'}
        </button>
        <button className="btn" onClick={onExit} data-testid="story-exit">
          Exit
        </button>
      </div>
    </div>
  );
}
