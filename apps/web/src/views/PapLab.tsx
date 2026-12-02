import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, postSse } from '../api';
import { ScreenFor, Json, useToast } from '../ui';

type Condition = 'valid' | 'domain' | 'version' | 'endpoint' | 'missing' | 'blocked';
interface Ev { title: string; description: string; exchange: unknown; fail?: boolean; elapsed: number }

export function PapLab({ scenarioId }: { scenarioId: string }) {
  const [condition, setCondition] = useState<Condition>('valid');
  const [trace, setTrace] = useState<Ev[]>([]);
  const [selected, setSelected] = useState<number>(-1);
  const [busy, setBusy] = useState(false);
  const notify = useToast();
  const doc = useQuery({ queryKey: ['pap-doc', condition], queryFn: () => api<any>(`/api/pap/document?condition=${condition}`) });

  const run = async (c: Condition) => {
    setBusy(true);
    setTrace([]);
    setSelected(-1);
    try {
      await postSse('/api/pap/test', { condition: c, scenario_id: scenarioId }, (event, data) => {
        if (event === 'trace') setTrace((t) => { setSelected(t.length); return [...t, data]; });
        if (event === 'error') notify(data.message);
      });
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const failed = trace.some((t) => t.fail);
  const status = busy ? ['Running', 'b-clar'] : failed ? ['Stopped', 'b-no'] : trace.length ? ['Complete', 'b-ok'] : ['Ready', 'b-n'];
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(doc.data?.document, null, 2)], { type: 'application/json' }));
    a.download = 'poppy-sample.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    notify('Sample discovery document downloaded.');
  };

  return (
    <section className="view on" id="v-paplab" aria-labelledby="pap-h1">
      <div className="hdr">
        <div>
          <ScreenFor>Ridgeline and DaVinci teams · DaVinci portal</ScreenFor>
          <div className="eyebrow">PERSONAL AGENT PROTOCOL / DISCOVERY LAB</div>
          <h1 id="pap-h1">A brand identity. A discoverable service.</h1>
          <div className="sub">Inspect how a compatible test client reaches DaVinci through the brand’s domain.</div>
        </div>
        <span className="badge b-n">Discovery subset · public research</span>
      </div>
      <div className="pap-hero">
        <div>
          <h2>Ridgeline stays the company. DaVinci operates the capability.</h2>
          <p>A server-side test client fetches the discovery document over HTTP, validates selected fields, connects with the MCP SDK client, lists tools and evaluates the current scenario ({scenarioId}).</p>
          <p><b>A bounded compatibility experiment.</b> It tests how a client reaches a <i>known</i> brand’s service from the brand’s domain file. No universal discovery, no Muse adoption, no protocol changes, and no live ChatGPT or Muse connection.</p>
        </div>
        <div className="identity-line">
          <span>Personal agent<br /><small>Test client</small></span>
          <span>Ridgeline domain<br /><small>Brand identity</small></span>
          <span>DaVinci service<br /><small>Product research</small></span>
        </div>
      </div>
      <div className="bar">
        <label className="k" htmlFor="papCase">Test condition</label>
        <select id="papCase" value={condition} disabled={busy} onChange={(e) => { setCondition(e.target.value as Condition); setTrace([]); }}>
          <option value="valid">Valid discovery document</option>
          <option value="domain">Organization domain mismatch</option>
          <option value="version">Incompatible protocol version</option>
          <option value="endpoint">Insecure MCP endpoint</option>
          <option value="missing">No supported API advertised</option>
        </select>
        <button className="btn pri" onClick={() => run(condition)} disabled={busy} data-testid="pap-run">{busy ? 'Running test…' : 'Run discovery test'}</button>
        <button className="btn" onClick={() => run('blocked')} disabled={busy} data-testid="pap-blocked">Test blocked account action</button>
      </div>
      <div className="grid-a">
        <div className="stack">
          <div className="card">
            <h2>Request trace <span className={`badge ${status[1]}`} data-testid="pap-status">{status[0]}</span></h2>
            <div className="trace" data-testid="pap-trace" aria-live="polite">
              {!trace.length && <div className="trace-empty">Run the test to inspect discovery, field checks, tool enumeration and the computed decision.</div>}
              {trace.map((t, i) => (
                <div key={i} className={`trace-item ${t.fail ? 'fail' : ''}`}>
                  <button onClick={() => setSelected(i)} aria-pressed={selected === i}>
                    <span className="timing">{t.elapsed} ms</span>
                    <b>{t.title}</b>
                    <small>{t.description}</small>
                  </button>
                </div>
              ))}
            </div>
          </div>
          <div className="card">
            <h2>Scope of this experiment</h2>
            <div className="scope-grid">
              <div className="callout ok"><b>Local MCP execution</b><br />Product search, evaluation, comparison and purchase links over real MCP (Streamable HTTP).</div>
              <div className="callout ok"><b>PAP discovery subset</b><br />poppy.json fetch, path, domain, version and HTTPS checks.</div>
              <div className="callout"><b>Not implemented</b><br />Signed PAP sessions, OAuth, customer accounts, payments or real external discovery.</div>
            </div>
            <p className="small muted">Fault conditions are injected by the test harness after fetching the real document and are labelled in the trace. Locally, http:// on loopback is accepted as a dev exception; deployments should use an https PUBLIC_BASE_URL. This is not a PAP conformance implementation.</p>
            <a href="https://personalagentprotocol.org/docs/1.0/spec" target="_blank" rel="noreferrer">PAP 1.0 specification</a>
          </div>
        </div>
        <div className="stack">
          <div className="card">
            <h2>Brand discovery document</h2>
            <div className="endpoint">{doc.data?.url}{doc.data?.injected ? ' · with injected fault' : ''}</div>
            {doc.data && <Json value={doc.data.document} />}
            <button className="btn" style={{ marginTop: 10 }} onClick={download}>Download sample document</button>
          </div>
          <div className="card">
            <h2>Selected exchange</h2>
            {trace[selected] ? <Json value={trace[selected].exchange} /> : <pre className="json">Select a trace event to inspect its request and response.</pre>}
          </div>
        </div>
      </div>
    </section>
  );
}
