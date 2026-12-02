import type { Framing } from './engine.js';
import { categoryFor } from './engine.js';
import type { ProductEvaluation, RequirementResult } from './types.js';

/**
 * Shopper-facing explanation of an engine result. Pure copy over engine output: it never changes a status.
 * The four situations the shopper experience must distinguish:
 *  - ask:       missing shopper information → one focused question
 *  - qualified: missing product evidence → a qualified answer; the brand gets a task
 *  - mismatch:  a genuine conflict → explain why, offer an alternative if one exists
 *  - match:     a supported match → explain why and offer the next step
 */
export type SummaryKind = 'match' | 'ask' | 'qualified' | 'mismatch' | 'none';

export interface ShopperSummary {
  kind: SummaryKind;
  lead: string;
  reason: string | null;
  tradeoff: string | null;
  question: string | null;
  size_note: string | null;
  /** Product facts the brand has not confirmed (become brand tasks). */
  gaps: string[];
  recommended: { id: string; name: string; size: string | null } | null;
}

const PREFIX = /^(Published brand guidance|Published limitation|Product record): /;
export const plain = (s: string) => s.replace(PREFIX, '');
const lc = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export function listJoin(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

const weight = (e: ProductEvaluation) => Number(e.product.attributes_basic.weight_g ?? 0);
const firstNotMet = (e: ProductEvaluation): RequirementResult =>
  e.results.find((r) => r.status === 'not_met' && r.key !== 'budget') ?? e.results.find((r) => r.status === 'not_met')!;
const unknownLabels = (e: ProductEvaluation) => e.results.filter((r) => r.status === 'unknown').map((r) => lc(r.label));

function supports(e: ProductEvaluation): string | null {
  const uses = e.results.filter((r) => r.status === 'met' && r.key !== 'budget' && r.key !== 'layer').map((r) => lc(r.label));
  const budget = e.results.find((r) => r.key === 'budget' && r.status === 'met');
  if (!uses.length && !budget) return null;
  const within = budget ? `within your £${budgetValue(budget)} budget` : '';
  if (!uses.length) return `It is ${within}.`;
  return `It supports ${listJoin(uses)}${within ? `, ${within}` : ''}.`;
}

function budgetValue(r: RequirementResult): string {
  return r.label.replace(/^Under £/, '');
}

function compareAlt(top: ProductEvaluation, alt: ProductEvaluation, brand: string): string {
  const adv: string[] = [];
  if (weight(alt) && weight(alt) < weight(top)) adv.push('lighter');
  if (alt.product.price_gbp < top.product.price_gbp) adv.push(`£${top.product.price_gbp - alt.product.price_gbp} cheaper`);
  const advText = adv.length ? ` is ${listJoin(adv)}, but` : '';
  switch (alt.status) {
    case 'not_suitable':
      return `${alt.product.name}${advText || ':'} ${lc(plain(firstNotMet(alt).reason))}.`;
    case 'unverified':
      return `${alt.product.name}${advText || ' is an option, but'} ${brand} hasn't confirmed ${listJoin(unknownLabels(alt))}.`;
    default:
      return `${alt.product.name} also matches${adv.length ? ` and is ${listJoin(adv)}` : ''}.`;
  }
}

export function shopperSummary(evals: ProductEvaluation[], framing: Framing): ShopperSummary {
  const brand = framing.brand.short_name;
  const base: ShopperSummary = { kind: 'none', lead: `No ${brand} products match this need.`, reason: null, tradeoff: null, question: null, size_note: null, gaps: [], recommended: null };
  const top = evals[0];
  if (!top) return base;
  const alt = evals[1];
  const positive = framing.positive !== false;
  const name = top.product.name;

  switch (top.status) {
    case 'verified_match':
      return {
        ...base,
        kind: 'match',
        lead: alt ? `${name} is the better match for this trip.` : `${name} matches the requirements checked.`,
        reason: supports(top),
        tradeoff: alt ? compareAlt(top, alt, brand) : null,
        size_note: top.size ? `Your measurement maps to ${top.size} under this demo's sample fit rule.` : null,
        recommended: { id: top.product.id, name, size: top.size ?? null },
      };
    case 'needs_clarification': {
      const missing = top.results.find((r) => r.missing_input)!.missing_input!;
      return {
        ...base,
        kind: 'ask',
        lead: `${name} looks right for this trip. One detail decides the size.`,
        reason: supports(top),
        tradeoff: alt ? compareAlt(top, alt, brand) : null,
        question: categoryFor(top.product).shopperQuestion(missing),
      };
    }
    case 'unverified': {
      const gaps = top.results.filter((r) => r.status === 'unknown').map((r) => r.label);
      if (!positive) {
        return { ...base, kind: 'qualified', lead: `No verified suitable ${brand} product; relevant suitability remains unknown.`, reason: `${brand} has not confirmed ${listJoin(gaps.map(lc))} for any shell in this catalog.`, gaps };
      }
      return {
        ...base,
        kind: 'qualified',
        lead: `${name} is the closest match, but ${brand} hasn't confirmed ${listJoin(gaps.map(lc))}.`,
        reason: supports(top),
        tradeoff: alt ? compareAlt(top, alt, brand) : null,
        gaps,
      };
    }
    case 'not_suitable': {
      if (!positive) {
        return { ...base, kind: 'mismatch', lead: 'Not suitable: an approved limitation conflicts with the requirement.', reason: `${name}: ${lc(plain(firstNotMet(top).reason))}.` };
      }
      const budgetOnly = evals.filter((e) => e.results.filter((r) => r.status === 'not_met').every((r) => r.key === 'budget') && e.results.every((r) => r.status !== 'unknown'));
      const cheapest = [...budgetOnly].sort((a, b) => a.product.price_gbp - b.product.price_gbp)[0];
      return {
        ...base,
        kind: 'mismatch',
        lead: evals.length > 1 ? `None of ${brand}'s options fit this request as stated.` : `${name} doesn't fit this request.`,
        reason: `${evals.map((e) => `${e.product.name}: ${lc(plain(firstNotMet(e).reason))}`).join('; ')}.`,
        tradeoff: cheapest ? `Raising the budget to £${cheapest.product.price_gbp} would bring ${cheapest.product.name} back into consideration.` : null,
      };
    }
  }
}

export function summaryText(s: ShopperSummary): string {
  return [s.lead, s.reason, s.tradeoff, s.size_note, s.question].filter(Boolean).join(' ');
}
