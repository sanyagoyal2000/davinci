import { outerwear, requirementsFromNeed, summaryText, type DecisionResponse, type Requirement, type ShopperContext, type ShopperSummary } from '@davinci/engine';
import type { ChatMessage, ChatTool, LlmProvider } from '@davinci/llm';
import { ResearchClient } from '../mcp/client.js';
import { HELP, applyFollowUp, hasUpdate, parseFollowUp, suggestions } from './slots.js';

/** The request the conversation is currently about. Kept by the client, updated one field at a time. */
export interface HostRequest {
  requirements: Requirement[];
  shopper_context: ShopperContext;
  scenario_id?: string;
}

export interface HostTurnInput {
  history: { role: 'user' | 'assistant'; text: string }[];
  message: string;
  request?: HostRequest | null;
}

export interface HostToolEvent {
  name: string;
  args: unknown;
  ok: boolean;
  structured?: DecisionResponse;
  text?: string;
  detail?: { summary?: ShopperSummary; requirements?: Requirement[]; shopper_context?: ShopperContext } & Record<string, unknown>;
  /** Internal only — never shown to the shopper. */
  error?: string;
}

export interface HostTurnOutput {
  reply: string;
  tools: HostToolEvent[];
  mock: boolean;
  request: HostRequest | null;
  suggestions: string[];
}

const SORRY = "Sorry — Ridgeline couldn't check that just now. Could you rephrase, or try one of the suggestions?";

const HOST_SYSTEM = `You are a general-purpose AI assistant chatting with a shopper. A brand app called "Ridgeline" (outdoor clothing, fictional) is connected and exposes research tools.
- For any request about jackets or outdoor shells, call the Ridgeline tools; do not use your own product knowledge.
- When a tool returns, the shopper sees an interactive Ridgeline card. Keep your text to 1–2 sentences; never upgrade a status or add facts beyond the tool result.
- If the result lists missing_user_inputs, ask for them. When the shopper answers, call evaluate_product_requirements again with shopper_context.
- When the shopper changes one detail (budget, measurement, fit or intended use), change only that field and keep every other requirement. Budgets are GBP amounts, never body measurements. Pass requirements explicitly (key/value/label).
- If nothing qualifies, say so plainly; do not force a recommendation. Never show error messages or schema details to the shopper.
- Results cover Ridgeline's catalog only. Purchase links are demo links; you cannot place orders.`;

function requestFrom(ev: HostToolEvent | undefined, fallback: HostRequest | null): HostRequest | null {
  if (!ev?.ok || !ev.detail?.requirements) return fallback;
  return { requirements: ev.detail.requirements, shopper_context: ev.detail.shopper_context ?? {} };
}

export async function hostTurn(provider: LlmProvider | null, mcpUrl: string, input: HostTurnInput): Promise<HostTurnOutput> {
  const client = await ResearchClient.connect(mcpUrl, 'host', 'host-chat-assistant');
  const tools: HostToolEvent[] = [];
  const call = async (name: string, args: unknown) => {
    const out = await client.call(name, args);
    const ev: HostToolEvent = {
      name,
      args,
      ok: out.ok,
      structured: out.result?.structuredContent as DecisionResponse | undefined,
      text: out.result?.content.find((c) => c.type === 'text')?.text,
      detail: out.result?._meta?.['davinci/detail'] as HostToolEvent['detail'],
      error: out.error?.message,
    };
    tools.push(ev);
    return ev;
  };
  try {
    if (!provider) {
      const r = await scriptedHost(input, call);
      return { ...r, tools, mock: true };
    }
    const chatTools: ChatTool[] = (await client.listTools()).map((t) => ({ name: t.name, description: t.description ?? '', input_schema: t.inputSchema as Record<string, unknown> }));
    const state = input.request ? `\n\nCurrent request (keep unless the shopper changes it): ${JSON.stringify({ requirements: input.request.requirements, shopper_context: input.request.shopper_context })}` : '';
    const messages: ChatMessage[] = [
      ...input.history.map((h): ChatMessage => ({ role: h.role, content: [{ type: 'text', text: h.text }] })),
      { role: 'user', content: [{ type: 'text', text: input.message }] },
    ];
    for (let step = 0; step < 8; step++) {
      const resp = await provider.chat({ system: HOST_SYSTEM + state, messages, tools: chatTools, effort: 'low', maxTokens: 4000 });
      messages.push({ role: 'assistant', content: resp.content, raw: resp.raw });
      if (resp.stopReason !== 'tool_use') {
        const reply = resp.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('\n').trim();
        const last = [...tools].reverse().find((t) => t.ok && t.detail);
        return { reply: reply || SORRY, tools, mock: false, request: requestFrom(last, input.request ?? null), suggestions: suggestions(last?.detail?.summary?.kind) };
      }
      const results: ChatMessage['content'] = [];
      for (const b of resp.content) {
        if (b.type !== 'tool_use') continue;
        const ev = await call(b.name, b.input);
        results.push(ev.ok ? { type: 'tool_result', tool_use_id: b.id, content: ev.text ?? JSON.stringify(ev.structured) } : { type: 'tool_result', tool_use_id: b.id, content: ev.error ?? 'error', is_error: true });
      }
      messages.push({ role: 'user', content: results });
    }
    return { reply: SORRY, tools, mock: false, request: input.request ?? null, suggestions: suggestions(undefined) };
  } finally {
    await client.close().catch(() => {});
  }
}

/** MOCK host: a clearly bounded set of follow-up intents. Every answer still comes from real MCP tool calls. */
async function scriptedHost(
  input: HostTurnInput,
  call: (n: string, a: unknown) => Promise<HostToolEvent>,
): Promise<Omit<HostTurnOutput, 'tools' | 'mock'>> {
  const prev = input.request ?? null;
  const f = parseFollowUp(input.message);

  // A brand-new need (no conversation yet).
  if (!prev) {
    const reqs = requirementsFromNeed(input.message, outerwear);
    if (!reqs.length) return { reply: `I can help you find a Ridgeline jacket. Tell me what it's for, your budget, and what you'll wear underneath.`, request: null, suggestions: ['Waterproof jacket for a 3-day hike over a thick fleece, under £200'] };
    const ctx: ShopperContext = f.chest !== undefined ? { chest_measurement_cm: f.chest, ...(f.fit ? { preferred_fit: f.fit } : {}), layer: 'thick_fleece' } : {};
    const ev = await call('evaluate_product_requirements', { requirements: reqs, ...(Object.keys(ctx).length ? { shopper_context: ctx } : {}) });
    if (!ev.ok) return { reply: SORRY, request: null, suggestions: suggestions(undefined) };
    return { reply: "Here's what Ridgeline can confirm for that.", request: requestFrom(ev, null), suggestions: suggestions(ev.detail?.summary?.kind) };
  }

  if (f.invalidChest !== undefined && f.chest === undefined && f.budget === undefined) {
    return { reply: `${f.invalidChest} cm is outside the 70–140 cm range this fit check supports. Could you double-check the measurement?`, request: prev, suggestions: suggestions('ask') };
  }
  if (!hasUpdate(f)) {
    return { reply: `I didn't catch a change there. ${HELP}`, request: prev, suggestions: suggestions(undefined) };
  }

  const next = applyFollowUp(prev.requirements, prev.shopper_context, f);
  const ev = await call('evaluate_product_requirements', {
    requirements: next.requirements,
    ...(Object.keys(next.context).length ? { shopper_context: next.context } : {}),
  });
  if (!ev.ok) return { reply: SORRY, request: prev, suggestions: suggestions(undefined) };
  const ack = next.changed.length ? `Updated your ${next.changed.join(' and ')}; everything else stays the same.` : '';
  return { reply: ack || summaryText(ev.detail!.summary!), request: requestFrom(ev, prev), suggestions: suggestions(ev.detail?.summary?.kind) };
}
