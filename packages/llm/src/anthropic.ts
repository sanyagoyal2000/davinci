import Anthropic from '@anthropic-ai/sdk';
import type { Block, ChatMessage, ChatRequest, ChatResponse, LlmProvider } from './index.js';

// Models that accept the server-side refusal fallback (`fallbacks: "default"`).
const FALLBACK_MODELS = /^claude-(sonnet-5-5|opus-5-5|opus-5|fable-5)/;

function toParam(m: ChatMessage): Anthropic.Beta.BetaMessageParam {
  if (m.role === 'assistant' && m.raw) return { role: 'assistant', content: m.raw as Anthropic.Beta.BetaContentBlockParam[] };
  return {
    role: m.role,
    content: m.content.map((b): Anthropic.Beta.BetaContentBlockParam => {
      if (b.type === 'text') return { type: 'text', text: b.text };
      if (b.type === 'tool_use') return { type: 'tool_use', id: b.id, name: b.name, input: b.input as Record<string, unknown> };
      return { type: 'tool_result', tool_use_id: b.tool_use_id, content: b.content, is_error: b.is_error };
    }),
  };
}

export class AnthropicProvider implements LlmProvider {
  readonly id = 'anthropic' as const;
  private client: Anthropic;
  constructor(apiKey: string, readonly model: string) {
    this.client = new Anthropic({ apiKey, maxRetries: 2 });
  }

  async chat(req: ChatRequest): Promise<ChatResponse> {
    const fallback = FALLBACK_MODELS.test(this.model);
    const stream = this.client.beta.messages.stream({
      model: this.model,
      max_tokens: req.maxTokens ?? 16000,
      system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
      messages: req.messages.map(toParam),
      ...(req.tools?.length
        ? { tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema as Anthropic.Beta.BetaTool.InputSchema })) }
        : {}),
      output_config: {
        effort: req.effort ?? 'medium',
        ...(req.jsonSchema ? { format: { type: 'json_schema' as const, schema: req.jsonSchema } } : {}),
      },
      ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
    });
    const msg = await stream.finalMessage();
    const content: Block[] = [];
    for (const b of msg.content) {
      if (b.type === 'text') content.push({ type: 'text', text: b.text });
      else if (b.type === 'tool_use') content.push({ type: 'tool_use', id: b.id, name: b.name, input: b.input });
    }
    const stop = msg.stop_reason;
    const stopReason: ChatResponse['stopReason'] =
      stop === 'end_turn' || stop === 'tool_use' || stop === 'max_tokens' || stop === 'refusal' ? stop : 'other';
    let json: unknown;
    if (req.jsonSchema && stopReason === 'end_turn') {
      const text = content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('');
      if (text.trim()) json = JSON.parse(text);
    }
    return { content, raw: msg.content, stopReason, json, usage: { input_tokens: msg.usage.input_tokens, output_tokens: msg.usage.output_tokens } };
  }
}
