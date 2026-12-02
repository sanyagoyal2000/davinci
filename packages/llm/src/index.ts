/**
 * Provider abstraction for the few places DaVinci uses an LLM:
 * drafting knowledge proposals, playing the shopper's agent, playing the shopper, and the host chat.
 * The LLM never decides suitability — the deterministic engine does.
 */
import { AnthropicProvider } from './anthropic.js';
import { OpenAICompatibleProvider } from './openai.js';

export type Block =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean };

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: Block[];
  /** Provider-native assistant content, replayed verbatim (e.g. thinking blocks). */
  raw?: unknown;
}

export interface ChatTool {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

export interface ChatRequest {
  system: string;
  messages: ChatMessage[];
  tools?: ChatTool[];
  /** JSON schema the final text answer must follow. */
  jsonSchema?: Record<string, unknown>;
  maxTokens?: number;
  effort?: 'low' | 'medium' | 'high';
}

export interface ChatResponse {
  content: Block[];
  raw: unknown;
  stopReason: 'end_turn' | 'tool_use' | 'max_tokens' | 'refusal' | 'other';
  /** Parsed JSON when jsonSchema was requested and the turn ended with text. */
  json?: unknown;
  usage?: { input_tokens: number; output_tokens: number };
}

export interface LlmProvider {
  id: 'anthropic' | 'openai';
  model: string;
  chat(req: ChatRequest): Promise<ChatResponse>;
}

export interface LlmEnv {
  LLM_PROVIDER?: string;
  LLM_MODEL?: string;
  ANTHROPIC_API_KEY?: string;
  OPENAI_API_KEY?: string;
  OPENAI_BASE_URL?: string;
}

/** Returns null in MOCK mode (no key configured), so callers use scripted behaviour. */
export function createProvider(env: LlmEnv): LlmProvider | null {
  const want = (env.LLM_PROVIDER ?? 'anthropic').toLowerCase();
  if (want === 'mock') return null;
  if (want === 'openai') {
    if (!env.OPENAI_API_KEY) return null;
    return new OpenAICompatibleProvider(env.OPENAI_API_KEY, env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1', env.LLM_MODEL ?? 'gpt-4o-mini');
  }
  if (!env.ANTHROPIC_API_KEY) return null;
  return new AnthropicProvider(env.ANTHROPIC_API_KEY, env.LLM_MODEL ?? 'claude-sonnet-5-5');
}

export function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('No JSON object in model output');
  return JSON.parse(text.slice(start, end + 1));
}
