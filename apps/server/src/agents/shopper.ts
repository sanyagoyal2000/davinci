import type { ShopperContext } from '@davinci/engine';
import type { LlmProvider } from '@davinci/llm';

export interface HiddenShopper {
  chest_cm: number;
  preferred_fit: 'regular' | 'roomy';
  persona: string;
  need_text: string;
}

const SHOPPER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reply', 'disclosed_chest_measurement_cm', 'disclosed_preferred_fit'],
  properties: {
    reply: { type: 'string' },
    disclosed_chest_measurement_cm: { anyOf: [{ type: 'number' }, { type: 'null' }] },
    disclosed_preferred_fit: { anyOf: [{ type: 'string', enum: ['regular', 'roomy'] }, { type: 'null' }] },
  },
};

export interface ShopperAnswer {
  reply: string;
  disclosed: ShopperContext;
  note?: string;
}

/** Simulated human shopper. Answers ONLY from the hidden profile; anything else is "I don't know". */
export async function simulateShopper(provider: LlmProvider | null, hidden: HiddenShopper, question: string): Promise<ShopperAnswer> {
  if (!provider) return scriptedShopper(hidden, question);
  const system = `You are role-playing a shopper talking to your AI assistant. Stay in character and be brief (one or two sentences).
Your need: "${hidden.need_text}". About you: ${hidden.persona}
The ONLY personal facts you know: chest measurement ${hidden.chest_cm} cm; preferred fit: ${hidden.preferred_fit}.
Share a fact only if the assistant asks for it. If asked anything else (budget aside), say you don't know. Never invent other facts.
Report in the disclosed_* fields exactly which facts your reply shares (null if not shared).`;
  const resp = await provider.chat({ system, messages: [{ role: 'user', content: [{ type: 'text', text: question }] }], jsonSchema: SHOPPER_SCHEMA, effort: 'low', maxTokens: 2000 });
  const j = (resp.json ?? {}) as { reply?: string; disclosed_chest_measurement_cm?: number | null; disclosed_preferred_fit?: 'regular' | 'roomy' | null };
  const disclosed: ShopperContext = {};
  let note: string | undefined;
  if (j.disclosed_chest_measurement_cm != null) {
    // Guard: the simulated shopper may only disclose its hidden facts.
    if (j.disclosed_chest_measurement_cm !== hidden.chest_cm) note = `Shopper model reported ${j.disclosed_chest_measurement_cm} cm; corrected to the hidden profile.`;
    disclosed.chest_measurement_cm = hidden.chest_cm;
  }
  if (j.disclosed_preferred_fit != null) disclosed.preferred_fit = hidden.preferred_fit;
  return { reply: j.reply ?? "I'm not sure.", disclosed, note };
}

export function scriptedShopper(hidden: HiddenShopper, question: string): ShopperAnswer {
  const q = question.toLowerCase();
  const parts: string[] = [];
  const disclosed: ShopperContext = {};
  if (/chest|measure|size/.test(q)) {
    parts.push(`My chest is ${hidden.chest_cm} cm.`);
    disclosed.chest_measurement_cm = hidden.chest_cm;
  }
  if (/fit|roomy|regular/.test(q)) {
    parts.push(`I prefer a ${hidden.preferred_fit} fit.`);
    disclosed.preferred_fit = hidden.preferred_fit;
  }
  return { reply: parts.length ? parts.join(' ') : "I don't know, sorry.", disclosed };
}
