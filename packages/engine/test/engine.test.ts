import { describe, expect, it } from 'vitest';
import {
  buildDecisionResponse,
  categoryFor,
  evaluate,
  evaluateRequirement,
  headline,
  nextStep,
  outerwear,
  parseBudget,
  productVerdict,
  requirementsFromNeed,
  textFallback,
  SEED_BRAND,
  SEED_PRODUCTS,
  SEED_PROPOSALS,
  SEED_RELEASE_V1,
  SEED_SCENARIOS,
  type KnowledgeSnapshot,
  type Mode,
  type Product,
  type PublishedKnowledge,
  type Requirement,
  type RequirementResult,
  type ShopperContext,
} from '../src/index.js';

const CG = SEED_PRODUCTS[0];
const MP = SEED_PRODUCTS[1];
const pk = (id: string): PublishedKnowledge => {
  const p = SEED_PROPOSALS.find((x) => x.id === id)!;
  return { id: p.id, product_id: p.product_id, kind: p.kind, requirement_key: p.requirement_key, statement: p.statement, rule: p.rule, evidence: p.evidence };
};
const snap = (ids: string[], version = 1): KnowledgeSnapshot => ({ version, published_at: '2026-12-01T00:00:00Z', items: ids.map(pk) });
const BASE = SEED_RELEASE_V1.filter((id) => id !== 'kp-cg-layer');
const V1 = snap(BASE);
const V2 = snap([...BASE, 'kp-cg-layer'], 2);
const V3 = snap([...BASE, 'kp-cg-layer', 'kp-cg-alpine'], 3);
const R = (key: string, value?: string | number): Requirement => ({ key, label: key, ...(value !== undefined ? { value } : {}) });
const sc = (id: string) => SEED_SCENARIOS.find((s) => s.id === id)!;
const products = (ids: string[]) => ids.map((id) => SEED_PRODUCTS.find((p) => p.id === id)!);

describe('requirement table', () => {
  // [product, requirement, mode, context, knowledge, expected status, reason contains, size?]
  const cases: [Product, Requirement, Mode, ShopperContext, KnowledgeSnapshot, RequirementResult['status'], string, string?][] = [
    [CG, R('budget', 200), 'basic', {}, V1, 'met', 'within budget'],
    [CG, R('budget', 150), 'service', {}, V1, 'not_met', 'over budget'],
    [CG, R('rain_light'), 'basic', {}, V1, 'met', 'waterproof construction'],
    [MP, R('rain_light'), 'basic', {}, V1, 'unknown', 'Not established in the basic record'],
    [MP, R('rain_light'), 'enriched', {}, V1, 'met', 'Designed for light rain and showers'],
    [{ ...MP, attributes_basic: { rain_use: 'light' } }, R('rain_light'), 'basic', {}, V1, 'met', 'light-rain shell'],
    [CG, R('packable'), 'basic', {}, V1, 'not_met', 'does not pack'],
    [MP, R('packable'), 'enriched', {}, V1, 'met', 'packs into its own pocket'],
    [CG, R('rain_sustained'), 'basic', {}, V1, 'unknown', 'Not established in the basic record'],
    [CG, R('rain_sustained'), 'enriched', {}, V1, 'met', 'Published brand guidance'],
    [MP, R('rain_sustained'), 'service', {}, V1, 'not_met', 'Limited to light rain'],
    [MP, R('multiday'), 'service', {}, V1, 'unknown', 'No published evidence'],
    [CG, R('layer', 'thick_fleece'), 'basic', {}, V2, 'unknown', 'basic record'],
    [CG, R('layer', 'thick_fleece'), 'service', {}, V1, 'unknown', 'No published garment guidance'],
    [MP, R('layer', 'thick_fleece'), 'service', {}, V2, 'unknown', 'No published garment guidance'],
    [CG, R('layer', 'thick_fleece'), 'service', {}, V2, 'needs_shopper_input', 'Chest measurement needed'],
    [CG, R('layer', 'thick_fleece'), 'enriched', {}, V2, 'needs_shopper_input', 'Chest measurement needed'],
    [CG, R('layer', 'thick_fleece'), 'enriched', { chest_measurement_cm: 96 }, V2, 'met', '120 cm ≥ 118 cm', 'L'],
    [CG, R('layer', 'thick_fleece'), 'service', { chest_measurement_cm: 96 }, V2, 'met', '120 cm ≥ 118 cm', 'L'],
    [CG, R('layer', 'thick_fleece'), 'service', { chest_measurement_cm: 96, preferred_fit: 'roomy' }, V2, 'met', '128 cm ≥ 124 cm', 'XL'],
    [CG, R('layer', 'thick_fleece'), 'service', { chest_measurement_cm: 82 }, V2, 'met', '104 cm ≥ 104 cm', 'S'],
    [CG, R('layer', 'thick_fleece'), 'service', { chest_measurement_cm: 110 }, V2, 'not_met', 'No available size provides 132 cm'],
    [CG, R('layer', 'thin_fleece'), 'service', { chest_measurement_cm: 96 }, V2, 'unknown', 'covers thick fleece only'],
    [CG, R('layer'), 'service', { chest_measurement_cm: 96, layer: 'thick_fleece' }, V2, 'met', 'Size L', 'L'],
    [CG, R('layer'), 'service', { chest_measurement_cm: 96 }, V2, 'met', 'Size L', 'L'],
    [CG, R('alpine'), 'basic', {}, V3, 'unknown', 'basic record'],
    [CG, R('alpine'), 'service', {}, V2, 'unknown', 'Alpine suitability has not been verified'],
    [CG, R('alpine'), 'enriched', {}, V3, 'not_met', 'Published limitation: Not designed for alpine winter climbing'],
  ];
  it.each(cases)('%#: %s / %s / %s', (product, req, mode, ctx, k, status, reason, size) => {
    const r = evaluateRequirement(product, req, mode, ctx, k);
    expect(r.status).toBe(status);
    expect(r.reason).toContain(reason);
    expect(r.size).toBe(size);
  });

  it('uses no garment guidance when measurements are missing', () => {
    const noChart = { ...CG, garment_measurements: null };
    expect(evaluateRequirement(noChart, R('layer', 'thick_fleece'), 'service', { chest_measurement_cm: 96 }, V2).reason).toBe('No approved garment measurements');
    const empty = { ...CG, garment_measurements: { chest_cm: {} } };
    expect(evaluateRequirement(empty, R('layer', 'thick_fleece'), 'service', {}, V2).status).toBe('unknown');
  });

  it('treats a rule with no layer constraint as applying to any layer', () => {
    const k = snap([]);
    k.items.push({ ...pk('kp-cg-layer'), rule: { type: 'ease_fit', ease_cm: { regular: 22, roomy: 28 } } });
    expect(evaluateRequirement(CG, R('layer', 'anything'), 'service', { chest_measurement_cm: 90 }, k).size).toBe('M');
  });

  it('returns null basic facts when the record is silent', () => {
    expect(outerwear.basicFact({ ...CG, attributes_basic: {} }, R('rain_light'))).toBeNull();
    expect(outerwear.basicFact(CG, R('multiday'))).toBeNull();
  });

  it('cites knowledge and source ids as evidence', () => {
    const r = evaluateRequirement(CG, R('layer', 'thick_fleece'), 'service', { chest_measurement_cm: 96 }, V2);
    expect(r.source_ids).toEqual(['kp-cg-layer', 'src-cg-spec-v2', 'src-cg-support', 'src-cg-reviews']);
  });

  it('never sets a size from review counts alone', () => {
    // Reviews are published but no ease rule exists → no size.
    const k = snap(BASE);
    k.items.push({ ...pk('kp-cg-layer'), rule: { status: 'met' } });
    const r = evaluateRequirement(CG, R('layer', 'thick_fleece'), 'service', { chest_measurement_cm: 96 }, k);
    expect(r.size).toBeUndefined();
    expect(r.status).toBe('unknown');
  });
});

describe('product verdicts', () => {
  const row = (status: RequirementResult['status']): RequirementResult => ({ key: 'k', label: 'k', status, reason: '', source_ids: [] });
  it.each([
    [['met', 'met'], 'verified_match'],
    [['met', 'needs_shopper_input'], 'needs_clarification'],
    [['needs_shopper_input', 'unknown'], 'unverified'],
    [['unknown', 'not_met'], 'not_suitable'],
    [['not_met', 'needs_shopper_input'], 'not_suitable'],
    [[], 'verified_match'],
  ] as const)('%j → %s', (rows, expected) => {
    expect(productVerdict(rows.map(row))).toBe(expected);
  });
});

describe('scenarios end to end', () => {
  const run = (id: string, mode: Mode, k: KnowledgeSnapshot, ctx: ShopperContext = {}) => {
    const s = sc(id);
    const evals = evaluate({ products: products(s.candidate_product_ids), requirements: s.requirements, mode, context: ctx, knowledge: k });
    const res = buildDecisionResponse(evals, { brand: SEED_BRAND, knowledge: k, mode, positive: s.eligibility === 'positive' });
    return { evals, res, head: headline(evals, { brand: SEED_BRAND, positive: s.eligibility === 'positive' }) };
  };

  it('AC1: fresh seed s1 service → Cairngorm unverified, Munro not suitable with reason', () => {
    const { evals, res } = run('s1', 'service', V1);
    expect(evals.map((e) => [e.product.id, e.status])).toEqual([['RL-CG3L', 'unverified'], ['RL-MNP', 'not_suitable']]);
    expect(evals[1].results.find((r) => r.status === 'not_met')!.reason).toBe('Published limitation: Limited to light rain');
    // Helmet hood fit is an open question, but irrelevant to a hiking request: it must not appear.
    expect(res.unknown_product_facts).toEqual(['Fits over a thick fleece']);
    expect(res.next_step).toBe('Tell the shopper suitability cannot be verified; offer alternatives');
    expect(res.purchase_options).toEqual([]);
  });

  it('AC2: after layering publish → needs_clarification asking for chest', () => {
    const { evals, res, head } = run('s1', 'service', V2);
    expect(evals[0].status).toBe('needs_clarification');
    expect(res.missing_user_inputs).toEqual(['chest_measurement_cm']);
    expect(res.next_step).toContain('chest measurement');
    expect(head).toContain('One shopper detail is needed');
    expect(res.knowledge_version).toBe('v2');
  });

  it('AC3: chest 96 regular → verified_match size L with rule + sources as evidence', () => {
    const { evals, res, head } = run('s1', 'service', V2, { chest_measurement_cm: 96, preferred_fit: 'regular' });
    expect(evals[0]).toMatchObject({ status: 'verified_match', size: 'L' });
    expect(res.candidates[0]).toEqual({ id: 'RL-CG3L', name: 'Cairngorm 3L Shell', status: 'verified_match', size: 'L' });
    const fit = res.evidence.find((e) => e.requirement === 'Fits over a thick fleece')!;
    expect(fit.source_ids).toContain('kp-cg-layer');
    expect(fit.source_ids).toContain('src-cg-spec-v2');
    expect(res.purchase_options.map((p) => p.url)).toEqual(['https://ridgeline.example/products/RL-CG3L', 'https://retailer.example/products/RL-CG3L']);
    expect(res.purchase_options.every((p) => p.availability === 'unknown')).toBe(true);
    expect(head).toBe('Cairngorm 3L Shell · size L matches the requirements checked.');
    expect(res.trade_offs.some((t) => t.includes('Sustained rain'))).toBe(true);
  });

  it('AC4: alpine negative scenario copy before and after limitation publish', () => {
    expect(run('s3', 'service', V2).head).toBe('No verified suitable Ridgeline product; relevant suitability remains unknown.');
    expect(run('s3', 'service', V3).head).toBe('Not suitable: an approved limitation conflicts with the requirement.');
  });

  it('s2 city commute → light-rain use is enrichment: basic cannot verify Munro', () => {
    expect(run('s2', 'basic', V1).evals[0]).toMatchObject({ status: 'unverified' });
    for (const m of ['enriched', 'service'] as Mode[]) {
      const { evals } = run('s2', m, V1);
      expect(evals[0]).toMatchObject({ status: 'verified_match' });
      expect(evals[0].product.id).toBe('RL-MNP');
      expect(evals[1].status).toBe('not_suitable');
    }
  });

  it('S1 sizes are computed from the chart and ease rule (seed: layering published)', () => {
    const SEED = snap(SEED_RELEASE_V1);
    expect(run('s1', 'service', SEED).evals[0].status).toBe('needs_clarification');
    expect(run('s1', 'service', SEED, { chest_measurement_cm: 96, preferred_fit: 'regular' }).evals[0]).toMatchObject({ status: 'verified_match', size: 'L' });
    expect(run('s1', 'service', SEED, { chest_measurement_cm: 100, preferred_fit: 'roomy' }).evals[0]).toMatchObject({ status: 'verified_match', size: 'XL' });
    const big = run('s1', 'service', SEED, { chest_measurement_cm: 140, preferred_fit: 'regular' });
    expect(big.evals[0].status).toBe('not_suitable');
    expect(big.head).toBe('Not suitable: no available size provides 162 cm garment chest.');
  });

  it('S4 helmet: unknown at start, answered once the helmet guidance is published', () => {
    const SEED = snap(SEED_RELEASE_V1);
    const before = run('s4', 'service', SEED);
    expect(before.evals[0]).toMatchObject({ status: 'unverified' });
    expect(before.res.unknown_product_facts).toEqual(['Hood fits over a climbing helmet']);
    const after = run('s4', 'service', snap([...SEED_RELEASE_V1, 'kp-cg-helmet']));
    expect(after.evals[0]).toMatchObject({ status: 'verified_match' });
    expect(after.evals[0].product.id).toBe('RL-CG3L');
    expect(run('s4', 'basic', snap([...SEED_RELEASE_V1, 'kp-cg-helmet'])).evals[0].status).toBe('unverified');
  });

  it('basic mode only uses basic attributes', () => {
    const { evals, res } = run('s1', 'basic', V3, { chest_measurement_cm: 96 });
    expect(evals[0].results.filter((r) => r.status === 'unknown').map((r) => r.key)).toEqual(['rain_sustained', 'multiday', 'layer']);
    expect(res.unknown_product_facts).not.toContain('Hood fits over a climbing helmet');
    expect(res.next_step).toContain('does not call the brand service');
  });

  it('enriched mode applies a supplied measurement (equal information → equal outcome)', () => {
    expect(run('s1', 'enriched', V2, { chest_measurement_cm: 96 }).evals[0]).toMatchObject({ status: 'verified_match', size: 'L' });
    expect(run('s1', 'enriched', V2).evals[0].status).toBe('needs_clarification');
  });

  it('positive not-suitable headline lowercases the reason', () => {
    const { head } = run('s1', 'service', V2, { chest_measurement_cm: 120 });
    expect(head).toBe('Not suitable: no available size provides 142 cm garment chest.');
  });

  it('ranking is stable for ties and orders ok < clar < unk < no', () => {
    const evals = evaluate({ products: [MP, CG], requirements: [R('budget', 500)], mode: 'service', context: {}, knowledge: V1 });
    expect(evals.map((e) => e.product.id)).toEqual(['RL-MNP', 'RL-CG3L']);
  });

  it('purchase options can be forced for a product', () => {
    const { evals } = run('s1', 'service', V1);
    const res = buildDecisionResponse(evals, { brand: SEED_BRAND, knowledge: V1, mode: 'service', purchaseFor: MP });
    expect(res.purchase_options[0].url).toContain('RL-MNP');
  });

  it('text fallback lists every candidate, inputs, unknowns and routes', () => {
    const a = run('s1', 'service', V2);
    const t = textFallback(a.evals, a.res, { brand: SEED_BRAND });
    expect(t).toContain('Shopper input needed: chest_measurement_cm');
    expect(t).toContain('Munro Packable (£140) — not suitable');
    expect(t).not.toContain('Hood fits');
    const alpine = run('s3', 'service', V2);
    expect(alpine.res.unknown_product_facts).toContain('Hood fits over a climbing helmet');
    expect(textFallback(alpine.evals, alpine.res, { brand: SEED_BRAND, positive: false })).toContain('Not known: Alpine winter climbing; Hood fits over a climbing helmet');
    const b = run('s1', 'service', V2, { chest_measurement_cm: 96 });
    expect(textFallback(b.evals, b.res, { brand: SEED_BRAND })).toContain('Purchase routes (demo links, availability unknown)');
  });
});

describe('copy helpers', () => {
  it('handles an empty candidate list', () => {
    expect(headline([], { brand: SEED_BRAND })).toBe('No Ridgeline products match this need.');
    expect(nextStep(undefined, 'service')).toContain('no products');
    const res = buildDecisionResponse([], { brand: SEED_BRAND, knowledge: V1, mode: 'service' });
    expect(res.candidates).toEqual([]);
    expect(res.trade_offs).toEqual([]);
  });

  it('next steps by mode and status', () => {
    const e = (status: 'verified_match' | 'unverified' | 'not_suitable') => ({ product: CG, status, results: [] });
    expect(nextStep(e('verified_match'), 'basic')).toBe('All stated requirements are supported by available data');
    expect(nextStep(e('unverified'), 'enriched')).toContain('does not call');
    expect(nextStep(e('verified_match'), 'service')).toBe('Present the recommendation and purchase routes');
    expect(nextStep(e('not_suitable'), 'service')).toBe('Exclude with the stated reason; offer alternatives');
  });

  it('asks for other missing inputs generically', () => {
    expect(outerwear.askFor('shoe_size_eu')).toBe('Ask the shopper for shoe size eu');
  });

  it('rejects products without a category module', () => {
    expect(() => categoryFor({ ...CG, category_id: 'nope' })).toThrow('No category rule module');
  });

  it('trade-offs skip ties and handle a cheaper second product', () => {
    const evals = evaluate({ products: [CG, MP], requirements: [R('rain_light'), R('packable')], mode: 'enriched', context: {}, knowledge: V1 });
    // MP wins (both met); CG not suitable on packable.
    expect(evals[0].product.id).toBe('RL-MNP');
    const res = buildDecisionResponse(evals, { brand: SEED_BRAND, knowledge: V1, mode: 'enriched' });
    expect(res.trade_offs).toEqual(['packable: Munro Packable meets it; Cairngorm 3L Shell is not met.', 'Munro Packable costs £45 less than Cairngorm 3L Shell.']);
    const same = evaluate({ products: [CG, { ...CG, id: 'X' }], requirements: [R('rain_light')], mode: 'basic', context: {}, knowledge: V1 });
    expect(buildDecisionResponse(same, { brand: SEED_BRAND, knowledge: V1, mode: 'basic' }).trade_offs).toEqual([]);
    const unknownVsNo = evaluate({ products: [CG, MP], requirements: [R('multiday'), R('packable')], mode: 'service', context: {}, knowledge: V1 });
    expect(buildDecisionResponse(unknownVsNo, { brand: SEED_BRAND, knowledge: V1, mode: 'service' }).trade_offs.some((t) => t.startsWith('multiday'))).toBe(true);
  });
});

describe('need parsing', () => {
  it.each([
    ['Waterproof jacket for 3 days of Highland hiking, over a thick fleece, under £200', ['rain_sustained', 'multiday', 'layer', 'budget']],
    ['Light jacket for a rainy city commute that packs small, under £150', ['rain_light', 'packable', 'budget']],
    ['Shell for alpine winter climbing, under £300', ['alpine', 'budget']],
    ['I need rain protection for a 3-day Highland hike, under £200, worn over a thick fleece', ['rain_sustained', 'multiday', 'layer', 'budget']],
    ['Waterproof shell for a day of scrambling that fits over my climbing helmet, under £200', ['rain_sustained', 'helmet_compatible', 'budget']],
    ['something nice', []],
  ])('%s', (text, keys) => {
    expect(requirementsFromNeed(text, outerwear).map((r) => r.key)).toEqual(keys);
  });

  it('parses budgets', () => {
    expect(parseBudget('under £200')).toBe(200);
    expect(parseBudget('about £99.50 please')).toBe(99.5);
    expect(parseBudget('no budget')).toBeUndefined();
  });

  it('does not add duplicate requirements', () => {
    expect(outerwear.parseNeed('packable packs small').filter((r) => r.key === 'packable')).toHaveLength(1);
  });
});
