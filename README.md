# DaVinci Decision Service — Ridgeline pilot (working prototype)

> A shopper or their AI agent expresses a need. DaVinci's brand decision service finds candidates in the
> brand's catalog, separates **missing shopper information** from **missing product evidence**, and resolves
> what it can. A brand-approved, **published** knowledge update changes the answers for both human and agent
> channels. The evaluator shows exactly what changed and what remains uncertain.

Everything here is fictional: Ridgeline Outdoor, its products, the "Authorized retailer", sources and shoppers
(`ridgeline.example`, `retailer.example`). **Sample data · no real brands · purchase buttons are demo actions.**

The visual design is a port of `reference/davinci_decision_service_final.html` (kept for comparison).

---

## Quick start

```bash
# Node 20+. pnpm is pinned via corepack (package.json → packageManager).
corepack enable
pnpm install
cp .env.example .env          # optional: add ANTHROPIC_API_KEY; leave empty for Mock LLM mode
pnpm dev                      # server :8787 (API + MCP + poppy.json) and web :5173
```

Open http://localhost:5173 (it opens on the Shopper experience). Without an API key the header shows **Mock LLM mode**: the assistant understands a bounded set of follow-ups (budget, chest measurement, fit, intended use), and the agent runs are labelled *Scripted MCP journey*. All tool calls are still real MCP calls.

Production-style single process (the server also serves the built web app):

```bash
pnpm build && pnpm start      # http://localhost:8787
```

Docker (one command):

```bash
docker compose up --build     # http://localhost:8787 · SQLite persisted in the davinci-data volume
```

Tests:

```bash
pnpm test        # typecheck + engine (100% coverage gate) + server/MCP integration + Playwright e2e
pnpm test:unit   # without the browser
```

---

## Architecture

```mermaid
flowchart LR
  subgraph Web["apps/web · React + Vite + TanStack Query"]
    AC[Agent test console]
    SH[Shopper in AI assistant<br/>Ridgeline card · text fallback]
    BP[Brand portal]
    PL[PAP lab]
  end

  subgraph Server["apps/server · Fastify + zod + SQLite (Drizzle)"]
    REST[REST API + SSE]
    MCP["/mcp · MCP Streamable HTTP<br/>4 public research tools<br/>ui://ridgeline/decision-card"]
    WK["/.well-known/poppy.json"]
    KS[Knowledge service<br/>proposals → approvals → releases → audit]
    ORCH[LLM orchestration<br/>drafting · agent client · simulated shopper · host chat · benchmark]
    MC[MCP SDK client]
    DB[(SQLite)]
  end

  ENG["packages/engine<br/>pure TS decision engine<br/>+ outerwear rule module + grading"]
  LLM["packages/llm<br/>Anthropic · OpenAI-compatible · (null = mock)"]

  Web -->|fetch / SSE| REST
  REST --> KS --> DB
  MCP --> ENG
  REST --> ENG
  KS -->|published release only| ENG
  ORCH --> LLM
  ORCH --> MC -->|HTTP| MCP
  PL --> REST -->|discovery test client| WK
  EXT[MCP Inspector · Claude Desktop<br/>any MCP client] -->|HTTPS tunnel| MCP
```

**Separation of concerns**

| Layer | Decides | Never does |
|---|---|---|
| `packages/engine` | Suitability, statuses, sizes, ranking, headline copy, grading | I/O, LLM calls |
| Category module (`categories/outerwear.ts`) | Jacket rules: basic facts, ease-fit sizing, alpine limitation, need parsing | Anything outside outerwear |
| Knowledge service | Which proposals are approved, which release is live | Lets drafts reach a channel |
| LLMs | Draft proposals, play the agent, play the shopper, run the host chat | Decide suitability or invent facts |

### Decision rules (deterministic)

- Statuses: `verified_match`, `needs_clarification`, `unverified`, `not_suitable`. Requirement statuses: `met`, `needs_shopper_input`, `unknown`, `not_met`. **Unknown ≠ unsuitable.**
- `budget`: met if price ≤ max.
- Basic-record facts (waterproof, light-rain shell, packs into pocket) count in every mode.
- `basic` mode: everything else is `unknown` ("Not established in the basic record").
- `enriched` / `service`: only **published** knowledge counts.
- `layer`: unknown without a published layering rule. With one, `needs_shopper_input` until a chest measurement arrives (service mode only). Required chest = chest + ease (22 cm regular / 28 cm roomy); the smallest size whose garment chest is ≥ that gives `met` with a size, otherwise `not_met`. **Review counts never set a size.**
- `alpine`: `not_met` only when the limitation is published, otherwise `unknown`.
- Verdict: any not_met → not_suitable; else any unknown → unverified; else any shopper input needed → needs_clarification; else verified_match. Ranking follows that order and is stable on ties.
- Negative scenarios: "No verified suitable Ridgeline product; relevant suitability remains unknown." or, with a published limitation, "Not suitable: an approved limitation conflicts with the requirement."
- Next steps are shopper-facing only. Brand gaps go to the portal's **Unanswered questions**, built from `unknown_product_facts` in MCP logs and agent runs.

---

## MCP server (`POST /mcp`, Streamable HTTP, stateless)

| Tool | Input (zod, strict) | Notes |
|---|---|---|
| `find_products_for_need` | `need_text?`, `requirements[]?`, `budget{amount,currency:"GBP"}?`, `market?:"GB"`, `category?`, `scenario_id?` | Ranks candidates with no shopper context |
| `evaluate_product_requirements` | `product_id?`, `requirements[]?`, `shopper_context{chest_measurement_cm 70–140, preferred_fit, layer}?`, `scenario_id?` | **MCP App** `ui://ridgeline/decision-card` |
| `compare_products` | `product_ids[2..5]`, `criteria[]?`, `shopper_context?`, `scenario_id?` | **MCP App** `ui://ridgeline/decision-card` |
| `get_purchase_options` | `product_id`, `size?`, `market?` | Demo links; `availability: "unknown"` |

- Requirements share one category-independent shape `{key, value?, label?}`, mapped by the category module.
- Every result returns `structuredContent` (the shared contract, also declared as `outputSchema`), a plain-text fallback, and the contract JSON as text. The card's per-candidate detail is in `_meta["davinci/detail"]`, outside the contract.
- Invalid arguments and unknown tools return **JSON-RPC errors** (`-32602`). `place_order`, or any other name, returns "Only public research tools are available".
- Every call is logged (channel, tool, args, validity, latency, release version) → `GET /api/mcp-logs`.
- The decision card is a self-contained MCP App (ext-apps `App` bundle inlined, no network). Its fit form calls `evaluate_product_requirements` again through `app.callServerTool`. The web app's card is a React port that calls the same tool through a server-side MCP client.

### Use it from MCP Inspector

```bash
pnpm start                      # or pnpm dev
pnpm inspector                  # = npx @modelcontextprotocol/inspector
```
In the Inspector: Transport **Streamable HTTP**, URL `http://localhost:8787/mcp`, Connect. Then try *Tools → List*,
`evaluate_product_requirements` with `{"scenario_id":"s1"}`, *Resources → ui://ridgeline/decision-card*, and
`place_order` to see the JSON-RPC rejection.

### Add it to Claude Desktop as a custom connector

Custom connectors are reached from the internet, so expose the server over HTTPS first:

```bash
cloudflared tunnel --url http://localhost:8787     # or: ngrok http 8787
# copy the https URL, then restart the server with it as the public origin:
PUBLIC_BASE_URL=https://<your-tunnel-host> PAP_ALLOW_LOOPBACK_HTTP=false pnpm start
```
In Claude Desktop: **Settings → Connectors → Add custom connector**, name it "Ridgeline (demo)", URL
`https://<your-tunnel-host>/mcp`, no authentication. Start a chat and ask, for example, "I need a waterproof jacket for 3 days of
Highland hiking, over a thick fleece, under £200". Whether the host renders the MCP App card or only the
text fallback depends on the host's MCP Apps support. This prototype makes no claim about that.

---

## Poppy / PAP discovery (PAP lab)

`GET /.well-known/poppy.json` is generated from the brand record:

```json
{ "protocol_version": "1.0",
  "organization": { "name": "Ridgeline Outdoor (fictional)", "domain": "<host of PUBLIC_BASE_URL>" },
  "apis": [{ "type": "mcp", "url": "<PUBLIC_BASE_URL>/mcp", "description": "Public product research: …" }] }
```

Field names were checked against the [PAP 1.0 spec](https://personalagentprotocol.org/docs/1.0/spec) (§3) on
2026-12-02. Notes from the spec that shaped the implementation:
- `organization.domain` must equal the host serving the document, **including a non-443 port**. The demo therefore uses the demo origin's host, not `ridgeline.example`.
- The document needs at least one of `agent`, `apis` or `web`. `apis[].type` may be `"mcp"` (Streamable HTTP).
- Every URL must be HTTPS. Redirects are followed, each hop must be HTTPS, and the final path must be exactly `/.well-known/poppy.json` with no query.

**Implemented subset:** the document, plus a server-side test client that fetches it over HTTP, follows redirects, validates path, domain, version 1.x and an HTTPS MCP endpoint, then connects with the MCP SDK client, lists tools and runs the current scenario. Fault conditions (domain mismatch, incompatible version, insecure endpoint, no supported API) are **injected by the harness after fetching the real document** and labelled in the trace. "Blocked account action" calls `place_order`.
**Not implemented:** auth/issuer metadata, scopes, signed sessions / `Poppy-Version`, `supported_versions`, agent/web/tasks/extensions, accounts or payments.
**Local-dev exception:** `PAP_ALLOW_LOOPBACK_HTTP=true` accepts `http://localhost` (the trace says so). Turn it off for HTTPS deployments.

---

## LLM features

| Feature | Real (API key set) | Mock mode |
|---|---|---|
| A · Draft from sources (portal) | LLM returns strict JSON (structured output) | Regex extractor over the same sources |
| B · Live agent (console) | LLM agent; in service mode it uses the MCP tools via the MCP SDK client; a second LLM plays the shopper from a hidden profile | Scripted agent that is faithful to its mode's data; scripted shopper |
| C · Host chat (shopper view) | LLM assistant with the MCP tools; card rendered inline | Keyword routing; still real MCP calls |
| D · Benchmark (portal) | N runs per mode × scenario (concurrency 3) | Same, scripted |

**Guardrails (drafting):** every quote must be a verbatim substring of a selected source, otherwise the proposal is rejected.
Guidance or claims backed by fewer than 2 independent sources, or only by reviews, are **high risk**. So is a fit rule without
cited garment measurements. High-risk items cannot be approved: the button is disabled and the reason is shown, and the API returns 409.
Everything drafted lands as **pending**.

**Grading (all deterministic, `packages/engine/src/grading.ts`):**
1. *Recommendation correct* against engine ground truth (service mode, current release, the facts the shopper actually disclosed).
2. *Tool selection* (service): a research tool was called, nothing unadvertised was called, and the agent re-evaluated after a measurement.
3. *Args valid*: no call was rejected by the schema.
4. *Response fidelity*: the final product, size and status match the latest tool result, and no `unknown_product_facts` were dropped.
No LLM judge is used.

**Metrics:** Qualified Unbranded Recommendation Rate (positive scenarios, correct **and** verified) as "x of y runs".
Negative handling is counted as excluded / unknown / wrongly recommended. In service mode, Connected Decision Success = checks 2, 3 and 4 all pass.
Results are stored per release, so before/after publish can be compared.
*Local benchmark on a fictional catalog with simulated shoppers; not evidence of external platform behaviour.*

Model: `LLM_MODEL` (default `claude-sonnet-5-5`). Anthropic calls stream, use structured outputs (`output_config.format`),
`effort` (low for shopper and host, medium for agent and drafting), prompt caching on the system prompt, and the server-side
refusal fallback (`fallbacks: "default"`) on models that support it. Set `LLM_PROVIDER=openai` with `OPENAI_API_KEY`/`OPENAI_BASE_URL`
for any OpenAI-compatible endpoint.

---

## What is real vs simulated

| Item | Status |
|---|---|
| Decision engine, statuses, sizes, grading | **Real**, deterministic, 100% unit-test coverage |
| Approvals, releases (versioned), revoke, audit log, reset | **Real**, persisted in SQLite |
| MCP server (4 tools, JSON-RPC errors, MCP App resource, logging) | **Real**, Streamable HTTP, works with any MCP client |
| MCP clients (agent, host chat, PAP test, web card bridge) | **Real** `@modelcontextprotocol/sdk` clients over HTTP |
| `/.well-known/poppy.json` and the discovery test client | **Real** HTTP; PAP **subset** only; faults injected by the harness |
| LLM drafting, agent, shopper, host chat | **Real** with an API key; **scripted** in Mock LLM mode |
| Products, prices, sources, retailers, shoppers | **Fictional sample data** |
| Purchase routes | **Demo action**: no order, stock or delivery |
| Product feed (ACP), Merchant Center, JSON-LD, ChatGPT app | **External route · not connected** |
| Benchmark | Local, simulated shoppers; **not** evidence of external platform behaviour |
| Claims about Muse, ChatGPT or any host's tool selection | **None made** |

---

## Screens

| View | Who it is for | What it shows |
|---|---|---|
| **Shopper experience** (default) | The shopper, inside an AI assistant | Ridgeline-branded answer, one focused question, recommendation with reason and trade-off, brand-site / retailer handoff |
| **Brand workspace** | Ridgeline merchandising, e-commerce and support leads; DaVinci CS | Questions grouped as Needs review · Approved, awaiting publication · Published · Blocked; sources, proposed answer, before/after shopper answer |
| **Business impact** | Interviewer / business stakeholder | Journey steps observed, controlled comparison (same context), interaction journey, quality checks; agent contract checks collapsed |
| **Technical details** (drawer) | Ridgeline and DaVinci technical teams | Agent test console (scripted MCP journey or model-driven run), PAP discovery tests, MCP call log |

**Demo controls** (collapsible strip under the header): shopper need, and one-click states. *Interview start* resets the seed; the other states are *Guidance approved, not published*, *Guidance published* and *Shopper measurement shared*.

## 90-second interview click path

1. **Shopper experience** (0–20 s). The shopper asks for a waterproof jacket for 3 days over a thick fleece, under £200. Ridgeline answers honestly: the Cairngorm is the closest match, but the fit over a thick fleece isn't confirmed; the Munro is lighter but limited to light rain. A brand task is created.
2. **Brand workspace** (20–45 s). "Can the Cairngorm fit over a thick fleece?" Show why it matters, the three sources Ridgeline already owns, and the before/after shopper answer. **Approve**: nothing changes yet. **Publish approved changes**: release v2 reaches the local decision service.
3. **Shopper experience** (45–70 s). The assistant now asks one question. Enter **96 cm, Regular**, then **Check my size**. The card shows **Cairngorm 3L Shell · Size L**, with the reason, the trade-off and the sample-rule note. Click **Ridgeline site** to show the labelled demo handoff.
4. **Business impact** (70–90 s). Walk the journey (need → considered → resolved → qualified → handoff). The controlled comparison uses the same shopper details in every condition, the interaction journey names the information received, and the alpine scenario is correctly not recommended. Hover **Production North Star** for the definition.

Optional: type "Actually my budget is £150" to show the assistant updating only the budget and explaining that nothing qualifies.

## REST API

`GET /api/state` · `GET /api/scenarios` · `GET /api/products` · `PUT /api/shopper-context` · `POST /api/evaluate` (engine direct) ·
`GET /api/engine-check` · `GET /api/sources` · `GET|POST /api/proposals` · `GET /api/proposals/:id/preview` ·
`POST /api/proposals/:id/{approve|hold|revoke|ask-expert}` · `POST /api/sources/draft-proposals` · `POST /api/releases/publish` ·
`GET /api/releases` · `GET /api/audit` · `POST /api/agent-runs` (SSE) · `GET /api/agent-runs[/:id]` · `POST /api/benchmarks` ·
`GET /api/benchmarks[/latest|/:id]` · `POST /api/host/chat` · `POST /api/mcp/call` (web card → MCP bridge) ·
`GET /api/pap/document` · `POST /api/pap/test` (SSE) · `GET /api/mcp-logs` · `GET /api/unanswered` · `POST /api/demo/reset`

Security: API keys stay on the server, every input is validated with zod, LLM endpoints are rate-limited (20/min/IP), CORS is limited to `CORS_ORIGINS`,
the seed has no PII, and logging is structured (pino, auth headers redacted).

---

## Deployment notes

**Render** (Docker web service): connect the repo and choose *Docker*. Add a persistent disk mounted at `/data`. Set env
`PUBLIC_BASE_URL=https://<service>.onrender.com`, `PAP_ALLOW_LOOPBACK_HTTP=false`, and optionally `ANTHROPIC_API_KEY`, `LLM_MODEL`.
The health check path is `/api/health`.

**Fly.io**: `fly launch --no-deploy` (uses the Dockerfile), `fly volumes create davinci_data --size 1`, mount it at `/data` in
`fly.toml`, `fly secrets set ANTHROPIC_API_KEY=… PUBLIC_BASE_URL=https://<app>.fly.dev PAP_ALLOW_LOOPBACK_HTTP=false`, then `fly deploy`.
Keep a single machine, because SQLite is a local file.

**Tunnel for local demos**: `cloudflared tunnel --url http://localhost:8787`, then restart with `PUBLIC_BASE_URL` set to the tunnel URL so
poppy.json and the advertised MCP URL use HTTPS.

---

## Fixes relative to the reference file

- One clean render path per view: no duplicate `renderHuman`/`renderPortal` overrides, and the dead `confirmWinter` is removed.
- The high-risk Approve button is disabled with a visible reason; there are no hidden alert flows.
- `localStorage` state moved to server state (SQLite). `POST /api/demo/reset` restores the seed.
- Basic mode uses only basic attributes. Enriched mode never calls tools, which is enforced in the engine and in the agent runner, and tested.

## Repository layout

```
packages/engine   decision engine, outerwear rule module, grading, seed data (+ tests, 100% coverage)
packages/llm      provider abstraction: Anthropic, OpenAI-compatible
apps/server       Fastify API, MCP server + MCP App, PAP, agents, SQLite (+ integration tests)
apps/web          React UI (+ Playwright e2e in apps/web/e2e)
reference/        the approved single-file design reference
```
