import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

/**
 * MCP App resource (ui://ridgeline/decision-card). Rendered by MCP Apps hosts in a sandboxed iframe.
 * Ridgeline branding only: DaVinci is invisible to the shopper. The @modelcontextprotocol/ext-apps
 * self-contained bundle is inlined so the card needs no network access (empty CSP domains).
 */
let cached: string | null = null;

declare const __EXT_APPS_BUNDLE__: string | undefined;

function appBundle(): string {
  if (typeof __EXT_APPS_BUNDLE__ === 'string') return transform(__EXT_APPS_BUNDLE__);
  const require = createRequire(import.meta.url);
  const serverEntry = require.resolve('@modelcontextprotocol/ext-apps/server');
  // .../dist/src/server/index.js → .../dist/src/app-with-deps.js
  const file = join(dirname(serverEntry), '..', 'app-with-deps.js');
  return transform(readFileSync(file, 'utf8'));
}

function transform(src: string): string {
  const m = src.match(/export\s*\{([^}]*)\};?\s*$/);
  if (!m) throw new Error('Unexpected ext-apps bundle format');
  const entries = m[1].split(',').map((p) => p.trim().split(/\s+as\s+/));
  const appLocal = entries.find(([, exported]) => exported === 'App')?.[0];
  if (!appLocal) throw new Error('App export not found in ext-apps bundle');
  return `${src.slice(0, m.index)}\nwindow.__RidgelineApps = { App: ${appLocal} };`;
}

const CSS = `
:root{--rl-900:#173A2C;--rl-700:#24543F;--rl-600:#2F6B50;--rl-100:#E4EFE8;--sand:#F4F0E6;--ink:#16131F;--ink-2:#4A4657;--ink-3:#7A7688;--line:#E6E3EE;
--ok:#137A45;--ok-bg:#E8F6EE;--clar:#1D5BD8;--clar-bg:#EAF1FE;--unk:#9A5B00;--unk-bg:#FFF4E0;--no:#B4251B;--no-bg:#FDEDEB}
*{box-sizing:border-box}body{margin:0;font:14px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;color:var(--ink);background:transparent}
.bs{border:1px solid #DCD6C7;border-radius:14px;overflow:hidden;background:#fff}
.hero{position:relative;height:96px;background:var(--sand)}.hero svg{position:absolute;inset:0;width:100%;height:100%}
.wm{position:absolute;left:18px;top:16px;letter-spacing:.32em;font-weight:600;color:var(--rl-900);font-size:13px}
.hl{position:absolute;right:14px;bottom:12px;font-size:11px;color:#fff}
.prods{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;padding:14px}
.prod{border:1px solid var(--line);border-radius:12px;padding:12px}.prod.sel{border-color:var(--rl-600);box-shadow:0 0 0 1px var(--rl-600)}
.pn{font-weight:600}.pp{font-weight:600;margin:2px 0 6px}ul{margin:6px 0 0;padding-left:16px;color:var(--ink-2);font-size:12.5px}
.badge{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:500;padding:3px 10px;border-radius:999px}
.dot{width:8px;height:8px;border-radius:50%;background:currentColor}
.b-ok{background:var(--ok-bg);color:var(--ok)}.b-clar{background:var(--clar-bg);color:var(--clar)}.b-unk{background:var(--unk-bg);color:var(--unk)}.b-no{background:var(--no-bg);color:var(--no)}
.fit{margin:0 14px 14px;background:var(--rl-100);border-radius:12px;padding:14px}.fit h4{margin:0 0 2px}
.row{display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap;margin-top:10px}
label{display:block;font-size:12px;color:var(--ink-2);margin-bottom:4px;font-weight:500}
input,select{height:34px;border:1px solid #D6D2E2;border-radius:8px;padding:0 10px;font:inherit;background:#fff}
button{font:inherit;cursor:pointer;border-radius:8px;padding:7px 13px;border:1px solid #D6D2E2;background:#fff}
.brand{background:var(--rl-700);border-color:var(--rl-700);color:#fff}
button:focus-visible,input:focus-visible,select:focus-visible,summary:focus-visible{outline:3px solid #7FB59A;outline-offset:2px}
.out{margin-top:10px;border-radius:10px;padding:10px 12px;font-size:13px;background:#fff}
.err{color:var(--no);font-size:12px;min-height:16px;margin-top:4px}
details{margin:0 14px 10px;border:1px solid var(--line);border-radius:10px}summary{padding:10px 14px;cursor:pointer;font-weight:500}
details>div{padding:0 14px 12px;color:var(--ink-2);font-size:13px}
.buy{margin:0 14px 14px;display:flex;gap:10px;align-items:center;flex-wrap:wrap;border-top:1px solid var(--line);padding-top:14px}
.muted{color:var(--ink-3);font-size:12px}.note{margin:0 14px 14px;padding:10px 12px;border-radius:10px;background:var(--unk-bg);color:#6B4100;font-size:13px}
`;

const SCRIPT = `
const { App } = window.__RidgelineApps;
const LBL = { verified_match:['Verified match','b-ok'], needs_clarification:['Needs clarification','b-clar'], unverified:['Unverified','b-unk'], not_suitable:['Not suitable','b-no'] };
const RL = { met:'Met', needs_shopper_input:'Needs your input', unknown:'Unknown', not_met:'Not met' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const badge = (st) => '<span class="badge '+LBL[st][1]+'"><span class="dot"></span>'+LBL[st][0]+'</span>';
const root = document.getElementById('root');
let state = { res: null, detail: null, fit: 'regular', chest: '', bought: null, busy: false, error: '' };
const app = new App({ name: 'ridgeline-decision-card', version: '1.0.0' });

function render() {
  const { res, detail } = state;
  if (!res || !detail) { root.innerHTML = '<div class="bs" style="padding:16px">Waiting for Ridgeline results…</div>'; return; }
  const top = detail.evaluations[0];
  const layer = detail.requirements.find((r) => r.key === 'layer');
  const layerRow = top && top.results.find((r) => r.key === 'layer');
  const prods = detail.evaluations.map((e) => '<div class="prod '+(e.status==='verified_match'||e.status==='needs_clarification'?'sel':'')+'"><div class="pn">'+esc(e.name)+'</div><div class="pp">£'+e.price_gbp+'</div>'+badge(e.status)+(e.size?' <b>Size '+esc(e.size)+'</b>':'')+'<ul>'+e.results.map((r)=>'<li>'+esc(r.label)+': '+RL[r.status]+'</li>').join('')+'</ul></div>').join('');
  let fitOut = '';
  if (layerRow) {
    const cls = layerRow.status==='met'?'var(--ok-bg)':layerRow.status==='not_met'?'var(--no-bg)':'#fff';
    fitOut = layerRow.status==='unknown' ? 'Layering guidance is not published by Ridgeline yet, so a size can’t be suggested.' : esc(layerRow.reason);
    fitOut = '<div class="out" style="background:'+cls+'">'+fitOut+'</div>';
  }
  const fit = layer ? '<div class="fit"><h4>Check the fit with your layers</h4><div class="muted">You plan to wear a thick fleece. Add your chest measurement.</div>'+
    '<form id="f" class="row"><div><label for="chest">Chest (cm)</label><input id="chest" type="number" min="70" max="140" step="0.1" placeholder="e.g. 96" value="'+esc(state.chest)+'"></div>'+
    '<div><label for="pf">Preferred fit</label><select id="pf"><option value="regular"'+(state.fit==='regular'?' selected':'')+'>Regular</option><option value="roomy"'+(state.fit==='roomy'?' selected':'')+'>Roomy</option></select></div>'+
    '<button class="brand" '+(state.busy?'disabled':'')+'>'+(state.busy?'Checking…':'Check fit')+'</button></form><div class="err" role="alert">'+esc(state.error)+'</div>'+fitOut+
    '<div class="muted" style="margin-top:6px">A size is suggested only when approved garment measurements and a published fit rule support it.</div></div>' : '';
  const ev = res.evidence.map((e)=>'<li><b>'+esc(e.requirement)+':</b> '+esc(e.basis)+'</li>').join('') || '<li>No supported conclusion yet.</li>';
  const routes = res.purchase_options.length ? res.purchase_options : (top ? [{seller:'Ridgeline direct'},{seller:'Authorized retailer'}] : []);
  const buy = '<div class="buy"><b>Purchase options</b>'+routes.map((o,i)=>'<button data-buy="'+esc(o.seller)+'" class="'+(i===0?'brand':'')+'">'+esc(o.seller)+' · demo</button>').join('')+'<span class="muted">Stock and delivery not verified</span></div>';
  const bought = state.bought ? '<div class="note" role="status"><b>Demo purchase handoff · '+esc(state.bought)+'.</b> No order is placed. Price is sample data; stock and delivery are not connected.</div>' : '';
  root.innerHTML = '<div class="bs"><div class="hero"><svg viewBox="0 0 600 120" preserveAspectRatio="none" aria-hidden="true"><rect width="600" height="120" fill="#E5EEE8"/><path d="M0 120V75L80 40 150 65 250 15 340 65 420 35 520 65 600 25V120" fill="#AAC7B5"/><path d="M0 120V105L130 55 250 90 380 50 490 90 600 65V120" fill="#638E77"/><path d="M0 120V105L130 95 280 110 400 80 600 105V120" fill="#24543F"/></svg><div class="wm">RIDGELINE OUTDOOR</div><div class="hl">'+esc(detail.scenario?detail.scenario.label:'Product comparison')+'</div></div>'+
    '<div style="padding:14px 14px 0"><div style="font-weight:600">'+esc(detail.summary?detail.summary.lead:detail.headline)+'</div><div class="muted" style="font-size:13px">'+esc(detail.summary?[detail.summary.reason,detail.summary.tradeoff,detail.summary.size_note,detail.summary.question].filter(Boolean).join(' '):'')+'</div></div><div class="prods">'+prods+'</div>'+fit+
    '<details><summary>Why these options?</summary><div>Results cover Ridgeline’s catalog only, not the whole market. '+esc(res.trade_offs.join(' '))+'</div></details>'+
    '<details><summary>Evidence and limitations</summary><div><ul>'+ev+'</ul>'+(res.unknown_product_facts.length?'<p>Not known: '+esc(res.unknown_product_facts.join(', '))+'</p>':'')+'<p>Knowledge '+esc(res.knowledge_version)+'. Sample data; products and retailers are fictional.</p></div></details>'+buy+bought+'</div>';
  const f = document.getElementById('f');
  if (f) f.onsubmit = (ev) => { ev.preventDefault(); checkFit(); };
  document.getElementById('chest')?.addEventListener('input', () => { state.error=''; });
  root.querySelectorAll('[data-buy]').forEach((b) => b.onclick = () => { state.bought = b.dataset.buy; render(); });
}

async function checkFit() {
  const raw = document.getElementById('chest').value, n = Number(raw);
  state.fit = document.getElementById('pf').value; state.chest = raw;
  if (!raw || !Number.isFinite(n) || n < 70 || n > 140) { state.error = 'Enter a chest measurement between 70 and 140 cm.'; render(); return; }
  state.busy = true; state.error = ''; render();
  try {
    const d = state.detail;
    const result = await app.callServerTool({ name: 'evaluate_product_requirements', arguments: {
      ...(d.scenario ? { scenario_id: d.scenario.id } : { requirements: d.requirements.map((r) => ({ key: r.key, label: r.label, ...(r.value !== undefined ? { value: r.value } : {}) })) }),
      shopper_context: { chest_measurement_cm: n, preferred_fit: state.fit, layer: 'thick_fleece' } } });
    apply(result);
  } catch (e) { state.error = 'Could not check the fit: ' + (e && e.message ? e.message : e); }
  state.busy = false; render();
}

function apply(result) {
  if (!result || result.isError) { state.error = 'Ridgeline could not evaluate this request.'; return; }
  state.res = result.structuredContent; state.detail = result._meta && result._meta['davinci/detail'];
  const c = state.detail && state.detail.shopper_context;
  if (c && c.chest_measurement_cm) state.chest = String(c.chest_measurement_cm);
  if (c && c.preferred_fit) state.fit = c.preferred_fit;
}

app.ontoolresult = (params) => { apply(params); render(); };
render();
app.connect().catch((e) => { root.innerHTML = '<div class="bs" style="padding:16px">Could not connect to the host: '+esc(e.message)+'</div>'; });
`;

export function decisionCardHtml(): string {
  if (cached) return cached;
  cached = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ridgeline</title><style>${CSS}</style></head>
<body><div id="root" aria-live="polite"></div><script type="module">${appBundle()}</script><script type="module">${SCRIPT}</script></body></html>`;
  return cached;
}
