import { MEASUREMENT_RANGE, outerwear, type Requirement, type ShopperContext } from '@davinci/engine';

/**
 * Bounded follow-up understanding for MOCK mode (and a safety net for the LLM host).
 * Budget, currency, body measurement, fit preference and intended use are extracted into
 * distinct fields, so "my budget is £150" can never become a 150 cm chest.
 */
export interface FollowUp {
  budget?: number;
  chest?: number;
  fit?: 'regular' | 'roomy';
  /** Use requirements mentioned in the message (category vocabulary). */
  uses: Requirement[];
  /** Words that looked like a measurement but were out of the supported range. */
  invalidChest?: number;
}

const BUDGET = [
  /£\s?(\d+(?:\.\d{1,2})?)/,
  /(\d+(?:\.\d{1,2})?)\s?(?:gbp|pounds|quid)\b/i,
  /\bbudget\b[^\d£]{0,25}(\d+(?:\.\d{1,2})?)/i,
  /\b(?:under|below|less than|up to|max(?:imum)?|spend)\s+(\d+(?:\.\d{1,2})?)\b(?!\s?cm)/i,
];
const CHEST = [/\bchest\b[^\d]{0,25}(\d{2,3}(?:\.\d)?)/i, /(\d{2,3}(?:\.\d)?)\s?cm\b/i];

export function parseFollowUp(text: string): FollowUp {
  const out: FollowUp = { uses: [] };
  let rest = text;
  for (const re of BUDGET) {
    const m = rest.match(re);
    if (m) {
      out.budget = Number(m[1]);
      rest = rest.replace(m[0], ' ');
      break;
    }
  }
  for (const re of CHEST) {
    const m = rest.match(re);
    if (m) {
      const n = Number(m[1]);
      if (n >= MEASUREMENT_RANGE.min && n <= MEASUREMENT_RANGE.max) out.chest = n;
      else out.invalidChest = n;
      break;
    }
  }
  if (/\broomy\b|\bloose\b|\brelaxed\b/i.test(text)) out.fit = 'roomy';
  else if (/\bregular\b|\bstandard\b|\bnormal fit\b/i.test(text)) out.fit = 'regular';
  out.uses = outerwear.parseNeed(rest).filter((r) => r.key !== 'layer' || /fleece|layer/i.test(text));
  return out;
}

export function hasUpdate(f: FollowUp): boolean {
  return f.budget !== undefined || f.chest !== undefined || f.fit !== undefined || f.uses.length > 0 || f.invalidChest !== undefined;
}

const RAIN = ['rain_sustained', 'rain_light'];

/** Apply only the fields the shopper changed; keep every other requirement and detail. */
export function applyFollowUp(requirements: Requirement[], ctx: ShopperContext, f: FollowUp) {
  let reqs = [...requirements];
  const changed: string[] = [];
  if (f.budget !== undefined) {
    reqs = reqs.filter((r) => r.key !== 'budget');
    reqs.push({ key: 'budget', value: f.budget, label: `Under £${f.budget}` });
    changed.push(`budget to £${f.budget}`);
  }
  for (const u of f.uses) {
    if (reqs.some((r) => r.key === u.key)) continue;
    if (RAIN.includes(u.key)) reqs = reqs.filter((r) => !RAIN.includes(r.key));
    reqs.push(u);
    changed.push(u.label.toLowerCase());
  }
  const next: ShopperContext = { ...ctx };
  if (f.chest !== undefined) {
    next.chest_measurement_cm = f.chest;
    next.layer = next.layer ?? 'thick_fleece';
    changed.push(`chest measurement to ${f.chest} cm`);
  }
  if (f.fit) {
    next.preferred_fit = f.fit;
    changed.push(`fit preference to ${f.fit}`);
  }
  return { requirements: reqs, context: next, changed };
}

export const HELP =
  'I can’t answer that from Ridgeline’s product information, but I can adjust your search: a new budget (“under £150”), your chest measurement (“chest 96 cm”), a roomier fit, or how you’ll use it (“light rain only”, “fits over a helmet”).';

export function suggestions(kind: string | undefined): string[] {
  const base = ['Actually my budget is £150', 'I prefer a roomy fit', 'It’s only for light rain'];
  return kind === 'ask' ? ['My chest is 96 cm, regular fit', ...base] : base;
}
