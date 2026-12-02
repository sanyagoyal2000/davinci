import { describe, expect, it } from 'vitest';
import {
  evaluate, listJoin, outerwear, plain, shopperSummary, summaryText, textFallback, buildDecisionResponse,
  SEED_BRAND, SEED_PRODUCTS, SEED_PROPOSALS, SEED_RELEASE_V1, SEED_SCENARIOS,
  type KnowledgeSnapshot, type Mode, type ShopperContext, type Requirement,
} from '../src/index.js';

const pk = (id: string) => { const p = SEED_PROPOSALS.find((x) => x.id === id)!; return { id: p.id, product_id: p.product_id, kind: p.kind, requirement_key: p.requirement_key, statement: p.statement, rule: p.rule, evidence: p.evidence }; };
const snap = (ids: string[], version = 1): KnowledgeSnapshot => ({ version, published_at: 'x', items: ids.map(pk) });
const BASE = SEED_RELEASE_V1.filter((id) => id !== 'kp-cg-layer');
const V1 = snap(BASE);
const V2 = snap([...BASE, 'kp-cg-layer'], 2);
const V3 = snap([...BASE, 'kp-cg-layer', 'kp-cg-alpine'], 3);
const sc = (id: string) => SEED_SCENARIOS.find((s) => s.id === id)!;
const run = (id: string, k: KnowledgeSnapshot, ctx: ShopperContext = {}, reqs?: Requirement[], mode: Mode = 'service') => {
  const s = sc(id);
  const evals = evaluate({ products: s.candidate_product_ids.map((p) => SEED_PRODUCTS.find((x) => x.id === p)!), requirements: reqs ?? s.requirements, mode, context: ctx, knowledge: k });
  return { evals, sum: shopperSummary(evals, { brand: SEED_BRAND, positive: s.eligibility === 'positive' }) };
};
const s1With = (budget: number) => sc('s1').requirements.map((r) => (r.key === 'budget' ? { ...r, value: budget, label: `Under £${budget}` } : r));

describe('shopper summary', () => {
  it('missing product evidence → qualified answer with a brand gap', () => {
    const { sum } = run('s1', V1);
    expect(sum).toMatchObject({ kind: 'qualified', gaps: ['Fits over a thick fleece'] });
    expect(sum.lead).toBe("Cairngorm 3L Shell is the closest match, but Ridgeline hasn't confirmed fits over a thick fleece.");
    expect(sum.tradeoff).toBe('Munro Packable is lighter and £45 cheaper, but limited to light rain.');
  });

  it('missing shopper information → one focused question', () => {
    const { sum } = run('s1', V2);
    expect(sum.kind).toBe('ask');
    expect(sum.question).toContain('chest measurement');
    expect(sum.reason).toBe('It supports sustained rain and multi-day hiking, within your £200 budget.');
  });

  it('supported match → reason, trade-off and sample-rule size note', () => {
    const { sum } = run('s1', V2, { chest_measurement_cm: 96, preferred_fit: 'regular' });
    expect(sum.kind).toBe('match');
    expect(sum.lead).toBe('Cairngorm 3L Shell is the better match for this trip.');
    expect(sum.size_note).toBe("Your measurement maps to L under this demo's sample fit rule.");
    expect(sum.recommended).toEqual({ id: 'RL-CG3L', name: 'Cairngorm 3L Shell', size: 'L' });
    expect(summaryText(sum)).toContain('limited to light rain');
  });

  it('genuine mismatch (budget £150) → explains and suggests the budget that would work', () => {
    const { sum } = run('s1', V2, { chest_measurement_cm: 96 }, s1With(150));
    expect(sum.kind).toBe('mismatch');
    expect(sum.lead).toBe("None of Ridgeline's options fit this request as stated.");
    expect(sum.reason).toBe('Cairngorm 3L Shell: £185 is over budget; Munro Packable: limited to light rain.');
    expect(sum.tradeoff).toBe('Raising the budget to £185 would bring Cairngorm 3L Shell back into consideration.');
    expect(sum.recommended).toBeNull();
  });

  it('negative scenario copy (unknown and excluded)', () => {
    expect(run('s3', V2).sum).toMatchObject({ kind: 'qualified', lead: 'No verified suitable Ridgeline product; relevant suitability remains unknown.' });
    expect(run('s3', V3).sum).toMatchObject({ kind: 'mismatch', lead: 'Not suitable: an approved limitation conflicts with the requirement.' });
  });

  it('single product and alternative variants', () => {
    const one = run('s3', V2, {}, [{ key: 'budget', value: 300, label: 'Under £300' }]);
    expect(one.sum).toMatchObject({ kind: 'match', lead: 'Cairngorm 3L Shell matches the requirements checked.', reason: 'It is within your £300 budget.', tradeoff: null });
    const city = run('s2', V1);
    expect(city.sum.tradeoff).toBe('Cairngorm 3L Shell: does not pack into its own pocket.');
    const both = run('s1', V1, {}, [{ key: 'rain_light', label: 'Light rain' }]);
    expect(both.sum.tradeoff).toBe('Munro Packable also matches and is lighter and £45 cheaper.');
    const altUnknown = run('s1', V1, {}, [{ key: 'packable', label: 'Packs small' }, { key: 'multiday', label: 'Multi-day hiking' }]);
    expect(altUnknown.sum.lead).toContain('closest match');
    const soloEvals = evaluate({ products: [SEED_PRODUCTS[0]], requirements: [{ key: 'packable', label: 'Packs small' }], mode: 'service', context: {}, knowledge: V2 });
    expect(shopperSummary(soloEvals, { brand: SEED_BRAND }).lead).toBe("Cairngorm 3L Shell doesn't fit this request.");
    const unknownAlt = run('s1', V1, {}, [{ key: 'multiday', label: 'Multi-day hiking' }]);
    expect(unknownAlt.sum.tradeoff).toBe("Munro Packable is lighter and £45 cheaper, but Ridgeline hasn't confirmed multi-day hiking.");
    const reverse = evaluate({ products: [SEED_PRODUCTS[1], SEED_PRODUCTS[0]], requirements: [{ key: 'multiday', label: 'Multi-day hiking' }], mode: 'service', context: {}, knowledge: V1 });
    // reverse is ranked [Cairngorm verified, Munro unverified]; give Munro no advantage.
    const noAdv = { ...reverse[1], product: { ...reverse[1].product, price_gbp: 999, attributes_basic: {} } };
    expect(shopperSummary([reverse[0], noAdv], { brand: SEED_BRAND }).tradeoff).toBe("Munro Packable is an option, but Ridgeline hasn't confirmed multi-day hiking.");
  });

  it('edge branches: no supported uses, equal alternatives, single products', () => {
    const CG = SEED_PRODUCTS[0];
    const layer = [{ key: 'layer', value: 'thick_fleece', label: 'Fits over a thick fleece' }];
    const fit = evaluate({ products: [CG], requirements: layer, mode: 'service', context: { chest_measurement_cm: 96 }, knowledge: V2 });
    expect(shopperSummary(fit, { brand: SEED_BRAND }).reason).toBeNull();
    const twin = { ...fit[0], product: { ...CG, id: 'TWIN' } };
    expect(shopperSummary([fit[0], twin], { brand: SEED_BRAND }).tradeoff).toBe('Cairngorm 3L Shell also matches.');
    const ask = evaluate({ products: [CG], requirements: layer, mode: 'service', context: {}, knowledge: V2 });
    expect(shopperSummary(ask, { brand: SEED_BRAND })).toMatchObject({ kind: 'ask', tradeoff: null });
    const unk = evaluate({ products: [CG], requirements: layer, mode: 'service', context: {}, knowledge: V1 });
    expect(shopperSummary(unk, { brand: SEED_BRAND })).toMatchObject({ kind: 'qualified', tradeoff: null });
  });

  it('no candidates and helpers', () => {
    expect(shopperSummary([], { brand: SEED_BRAND }).kind).toBe('none');
    expect(listJoin(['a'])).toBe('a');
    expect(listJoin(['a', 'b', 'c'])).toBe('a, b and c');
    expect(plain('Product record: x')).toBe('x');
    expect(outerwear.shopperQuestion('shoe_size')).toBe('Could you share your shoe size?');
  });

  it('text fallback leads with the same summary as the card', () => {
    const { evals, sum } = run('s1', V2, { chest_measurement_cm: 96 });
    const res = buildDecisionResponse(evals, { brand: SEED_BRAND, knowledge: V2, mode: 'service' });
    expect(textFallback(evals, res, { brand: SEED_BRAND }).startsWith(summaryText(sum))).toBe(true);
  });
});
