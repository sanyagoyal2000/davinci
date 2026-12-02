import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { AgentConsole } from '../views/AgentConsole';
import { PapLab } from '../views/PapLab';

type Tab = 'agent' | 'pap' | 'log';
const TABS: [Tab, string][] = [
  ['agent', 'Agent test console'],
  ['pap', 'PAP discovery'],
  ['log', 'MCP call log'],
];

/** Secondary surface for Ridgeline and DaVinci technical teams. Everything here is preserved functionality. */
export function TechnicalDrawer({ open, onClose, scenarioId, setScenarioId }: { open: boolean; onClose: () => void; scenarioId: string; setScenarioId: (s: string) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<Tab>('agent');
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="drawer" aria-labelledby="drawer-h" onClose={onClose} onCancel={onClose}>
      <div className="drawer-head">
        <div>
          <div className="eyebrow">TECHNICAL DETAILS · FOR RIDGELINE AND DAVINCI TEAMS</div>
          <h2 id="drawer-h">How agents reach the decision service</h2>
        </div>
        <button className="dialog-close" aria-label="Close technical details" onClick={onClose}>×</button>
      </div>
      <div className="seg drawer-tabs" role="tablist" aria-label="Technical views">
        {TABS.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      <div className="drawer-body">
        {open && tab === 'agent' && <AgentConsole scenarioId={scenarioId} setScenarioId={setScenarioId} />}
        {open && tab === 'pap' && <PapLab scenarioId={scenarioId} />}
        {open && tab === 'log' && <McpLog />}
      </div>
    </dialog>
  );
}

function McpLog() {
  const logs = useQuery({ queryKey: ['mcp-logs'], queryFn: () => api<any[]>('/api/mcp-logs?limit=60'), refetchInterval: 5000 });
  return (
    <div className="card">
      <h2>MCP call log</h2>
      <p className="muted small">Every call to the local MCP server: channel, tool, validity, latency and the release that answered it.</p>
      <div className="table-wrap">
        <table className="ev-mini" data-testid="mcp-log">
          <thead><tr><th>Time</th><th>Channel</th><th>Method / tool</th><th>Valid</th><th>Top status</th><th>Latency</th><th>Release</th></tr></thead>
          <tbody>
            {(logs.data ?? []).map((l) => (
              <tr key={l.id}>
                <td>{new Date(l.at).toLocaleTimeString()}</td>
                <td>{l.channel}</td>
                <td><code>{l.tool ?? l.method}</code>{l.error ? <div className="risk">{l.error}</div> : null}</td>
                <td>{l.valid ? 'yes' : 'no'}</td>
                <td>{l.top_status ?? '—'}</td>
                <td>{l.latency_ms} ms</td>
                <td>v{l.release_version}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
