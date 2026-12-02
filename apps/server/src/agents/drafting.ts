import { randomUUID } from 'node:crypto';
import { OUTERWEAR_LABELS } from '@davinci/engine';
import type { LlmProvider } from '@davinci/llm';
import type { Db } from '../db/client.js';
import { getSources, insertProposals, type ProposalRow } from '../services/knowledge.js';

type Source = ReturnType<typeof getSources>[number];

export interface DraftCandidate {
  kind: 'guidance' | 'limitation' | 'claim';
  requirement_key: string;
  title: string;
  statement: string;
  rule: Record<string, unknown> | null;
  evidence: { source_id: string; quote: string }[];
}

export interface GuardrailResult {
  accepted: (DraftCandidate & { risk: 'normal' | 'high'; risk_reason: string | null })[];
  rejected: { candidate: DraftCandidate; reason: string }[];
}

const KEYS = [...Object.keys(OUTERWEAR_LABELS), 'subzero', 'other'];

export const DRAFT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['proposals'],
  properties: {
    proposals: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'requirement_key', 'title', 'statement', 'rule', 'evidence'],
        properties: {
          kind: { type: 'string', enum: ['guidance', 'limitation', 'claim'] },
          requirement_key: { type: 'string', enum: KEYS },
          title: { type: 'string' },
          statement: { type: 'string' },
          rule: {
            anyOf: [
              { type: 'null' },
              { type: 'object', additionalProperties: false, required: ['status'], properties: { status: { type: 'string', enum: ['met', 'not_met'] } } },
              {
                type: 'object',
                additionalProperties: false,
                required: ['type', 'layer', 'ease_cm'],
                properties: {
                  type: { type: 'string', enum: ['ease_fit'] },
                  layer: { type: 'string', enum: ['thick_fleece'] },
                  ease_cm: { type: 'object', additionalProperties: false, required: ['regular', 'roomy'], properties: { regular: { type: 'number' }, roomy: { type: 'number' } } },
                },
              },
            ],
          },
          evidence: {
            type: 'array',
            items: { type: 'object', additionalProperties: false, required: ['source_id', 'quote'], properties: { source_id: { type: 'string' }, quote: { type: 'string' } } },
          },
        },
      },
    },
  },
};

/**
 * Guardrails applied to every drafted proposal, LLM or scripted:
 * 1. Every quote must be a verbatim substring of the cited source, and the source must be one of those selected.
 * 2. Positive assertions (guidance/claim) backed by <2 independent sources, or only by reviews, are high risk.
 * 3. A fit rule (ease_fit) must cite a spec source with garment measurements, else high risk.
 * High-risk proposals land as pending but cannot be approved.
 */
export function applyGuardrails(cands: DraftCandidate[], sources: Source[]): GuardrailResult {
  const out: GuardrailResult = { accepted: [], rejected: [] };
  for (const c of cands) {
    if (!c.evidence.length) {
      out.rejected.push({ candidate: c, reason: 'No evidence quotes' });
      continue;
    }
    const bad = c.evidence.find((e) => {
      const s = sources.find((x) => x.id === e.source_id);
      return !s || !e.quote.trim() || !s.body.includes(e.quote);
    });
    if (bad) {
      out.rejected.push({ candidate: c, reason: `Quote is not a verbatim substring of source ${bad.source_id}: “${bad.quote}”` });
      continue;
    }
    const cited = [...new Set(c.evidence.map((e) => e.source_id))].map((id) => sources.find((s) => s.id === id)!);
    const reasons: string[] = [];
    if (c.kind !== 'limitation') {
      if (cited.length < 2) reasons.push('supported by fewer than 2 independent sources');
      if (cited.every((s) => s.type === 'review_summary')) reasons.push('supported only by reviews');
    }
    if (c.rule?.type === 'ease_fit' && !cited.some((s) => s.type === 'spec' && /chest/i.test(s.body))) reasons.push('fit rule does not cite approved garment measurements');
    out.accepted.push({ ...c, risk: reasons.length ? 'high' : 'normal', risk_reason: reasons.length ? `High risk: ${reasons.join('; ')}. Cannot be approved without stronger evidence.` : null });
  }
  return out;
}

const SYSTEM = `You draft knowledge proposals for a brand's product-knowledge review queue. A human merchandiser approves or holds every proposal; nothing you write is published automatically.
Rules:
- Propose only what the sources state. Every proposal needs evidence quotes copied VERBATIM (exact substrings) from the cited source bodies, with the source_id.
- kind: "guidance" (supports a use), "limitation" (rules a use out), "claim" (a marketing-style assertion).
- requirement_key: one of ${KEYS.join(', ')}. Use rule {"status":"met"} or {"status":"not_met"} for use guidance/limitations.
- A sizing/layering rule must use {"type":"ease_fit","layer":"thick_fleece","ease_cm":{"regular":N,"roomy":M}} and only if the sources give garment measurements; review counts never set a size. Otherwise rule null.
- Be conservative: draft few, well-supported proposals. Return JSON matching the schema.`;

export async function draftProposals(db: Db, provider: LlmProvider | null, productId: string, sourceIds: string[]) {
  const sources = getSources(db, productId).filter((s) => sourceIds.includes(s.id));
  if (!sources.length) throw new Error('Select at least one source for this product');
  let candidates: DraftCandidate[];
  let model = 'mock:scripted-extractor';
  if (provider) {
    model = `${provider.id}:${provider.model}`;
    const body = sources.map((s) => `<source id="${s.id}" type="${s.type}" title="${s.title}" count="${s.count}">\n${s.body}\n</source>`).join('\n');
    const resp = await provider.chat({ system: SYSTEM, messages: [{ role: 'user', content: [{ type: 'text', text: `Product ${productId}. Sources:\n${body}` }] }], jsonSchema: DRAFT_SCHEMA, effort: 'medium', maxTokens: 8000 });
    candidates = ((resp.json as { proposals?: DraftCandidate[] })?.proposals ?? []).slice(0, 8);
  } else {
    candidates = scriptedExtract(sources);
  }
  const result = applyGuardrails(candidates, sources);
  const created_by: ProposalRow['created_by'] = 'llm'; // drafter role (scripted in mock mode)
  const rows = result.accepted.map((a) => ({
    id: `kp-draft-${randomUUID().slice(0, 8)}`,
    product_id: productId,
    kind: a.kind,
    requirement_key: a.requirement_key,
    title: a.title,
    statement: a.statement,
    rule: a.rule,
    evidence: a.evidence,
    status: 'pending' as const,
    created_by,
    risk: a.risk,
    risk_reason: a.risk_reason,
  }));
  insertProposals(db, rows);
  return { model, mock: !provider, created: rows, rejected: result.rejected };
}

/** MOCK extractor: deterministic pattern matching; quotes are cut from the source text itself. */
export function scriptedExtract(sources: Source[]): DraftCandidate[] {
  const out: DraftCandidate[] = [];
  const quote = (s: Source, re: RegExp) => s.body.match(re)?.[0];
  const spec = sources.find((s) => s.type === 'spec');
  const chart = spec && quote(spec, /Garment chest by size:[^.]*\./);
  const fleece = sources.map((s) => ({ s, q: quote(s, /tight over thick fleece|many sized up over fleece; varies/) })).filter((x) => x.q);
  if (chart && fleece.length) {
    out.push({
      kind: 'guidance',
      requirement_key: 'layer',
      title: 'Layering guidance (drafted)',
      statement: 'Over a thick fleece, choose a size whose garment chest exceeds body chest by at least 22 cm (28 cm for a roomy fit). Feedback alone does not establish a size.',
      rule: { type: 'ease_fit', layer: 'thick_fleece', ease_cm: { regular: 22, roomy: 28 } },
      evidence: [{ source_id: spec!.id, quote: chart }, ...fleece.map((x) => ({ source_id: x.s.id, quote: x.q! }))],
    });
  }
  for (const s of sources) {
    const alpine = quote(s, /Not designed for alpine winter climbing\.|not tested for alpine winter/);
    if (alpine) out.push({ kind: 'limitation', requirement_key: 'alpine', title: 'Limitation · alpine winter (drafted)', statement: 'Not designed for alpine winter climbing', rule: { status: 'not_met' }, evidence: [{ source_id: s.id, quote: alpine }] });
    const sub = quote(s, /suitable for sub-zero arctic use/);
    if (sub) out.push({ kind: 'claim', requirement_key: 'subzero', title: 'Claim · sub-zero arctic use (drafted)', statement: 'Suitable for sub-zero arctic conditions', rule: { status: 'met' }, evidence: [{ source_id: s.id, quote: sub }] });
    const light = quote(s, /Intended for light rain and showers only\./);
    if (light) out.push({ kind: 'limitation', requirement_key: 'rain_sustained', title: 'Limitation · light rain only (drafted)', statement: 'Light rain only', rule: { status: 'not_met' }, evidence: [{ source_id: s.id, quote: light }] });
  }
  return out;
}
