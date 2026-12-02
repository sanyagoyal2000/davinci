import { extractJson, type Block, type ChatRequest, type ChatResponse, type LlmProvider } from './index.js';

/** Optional OpenAI-compatible chat-completions provider (any compatible base URL). */
export class OpenAICompatibleProvider implements LlmProvider {
  readonly id = 'openai' as const;
  constructor(private apiKey: string, private baseUrl: string, readonly model: string) {}

  async chat(req: ChatRequest): Promise<ChatResponse> {
    const messages: unknown[] = [{ role: 'system', content: req.system }];
    for (const m of req.messages) {
      const texts = m.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('\n');
      const uses = m.content.filter((b) => b.type === 'tool_use') as Extract<Block, { type: 'tool_use' }>[];
      const results = m.content.filter((b) => b.type === 'tool_result') as Extract<Block, { type: 'tool_result' }>[];
      if (m.role === 'assistant') {
        messages.push({
          role: 'assistant',
          content: texts || null,
          ...(uses.length ? { tool_calls: uses.map((u) => ({ id: u.id, type: 'function', function: { name: u.name, arguments: JSON.stringify(u.input) } })) } : {}),
        });
      } else {
        for (const r of results) messages.push({ role: 'tool', tool_call_id: r.tool_use_id, content: r.content });
        if (texts) messages.push({ role: 'user', content: texts });
      }
    }
    const body = {
      model: this.model,
      max_tokens: req.maxTokens ?? 4000,
      messages,
      ...(req.tools?.length ? { tools: req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } })) } : {}),
      ...(req.jsonSchema ? { response_format: { type: 'json_schema', json_schema: { name: 'answer', schema: req.jsonSchema } } } : {}),
    };
    const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`OpenAI-compatible provider error ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const data = (await res.json()) as {
      choices: { message: { content: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] }; finish_reason: string }[];
      usage?: { prompt_tokens: number; completion_tokens: number };
    };
    const msg = data.choices[0].message;
    const content: Block[] = [];
    if (msg.content) content.push({ type: 'text', text: msg.content });
    for (const c of msg.tool_calls ?? []) content.push({ type: 'tool_use', id: c.id, name: c.function.name, input: JSON.parse(c.function.arguments || '{}') });
    const fr = data.choices[0].finish_reason;
    const stopReason = fr === 'tool_calls' ? 'tool_use' : fr === 'stop' ? 'end_turn' : fr === 'length' ? 'max_tokens' : 'other';
    const json = req.jsonSchema && stopReason === 'end_turn' && msg.content ? extractJson(msg.content) : undefined;
    return { content, raw: null, stopReason, json, usage: data.usage && { input_tokens: data.usage.prompt_tokens, output_tokens: data.usage.completion_tokens } };
  }
}
