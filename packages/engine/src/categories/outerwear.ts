import type {
  CategoryModule,
  Mode,
  Product,
  PublishedKnowledge,
  Requirement,
  RequirementResult,
  ShopperContext,
} from '../types.js';

/**
 * Outerwear · rain shells. All jacket-specific rules live here; the core engine and the
 * tool contracts know nothing about chests, fleeces or alpine use.
 */

export const OUTERWEAR_LABELS: Record<string, string> = {
  rain_sustained: 'Sustained rain',
  rain_light: 'Light rain',
  multiday: 'Multi-day hiking',
  packable: 'Packs small',
  layer: 'Fits over a thick fleece',
  alpine: 'Alpine winter climbing',
  helmet_compatible: 'Hood fits over a climbing helmet',
};

export const MEASUREMENT_RANGE = { min: 70, max: 140 } as const;

function result(
  req: Requirement,
  status: RequirementResult['status'],
  reason: string,
  source_ids: string[] = [],
  extra: Partial<RequirementResult> = {},
): RequirementResult {
  return { key: req.key, label: req.label, status, reason, source_ids, ...extra };
}

function sourcesOf(item: PublishedKnowledge): string[] {
  return [item.id, ...item.evidence.map((e) => e.source_id).filter((s, i, a) => a.indexOf(s) === i)];
}

function basicFact(product: Product, req: Requirement): RequirementResult | null {
  const a = product.attributes_basic;
  const src = [`${product.id}:basic_record`];
  if (req.key === 'rain_light') {
    if (a.waterproof === true) return result(req, 'met', 'Product record: waterproof construction', src);
    if (a.rain_use === 'light') return result(req, 'met', 'Product record: light-rain shell', src);
    return null;
  }
  if (req.key === 'packable' && typeof a.packs_into_own_pocket === 'boolean') {
    return a.packs_into_own_pocket
      ? result(req, 'met', 'Product record: packs into its own pocket', src)
      : result(req, 'not_met', 'Product record: does not pack into its own pocket', src);
  }
  return null;
}

function evaluateLayer(
  product: Product,
  req: Requirement,
  mode: Mode,
  ctx: ShopperContext,
  knowledge: PublishedKnowledge[],
): RequirementResult {
  const rule = knowledge.find(
    (k) => k.product_id === product.id && k.requirement_key === 'layer' && k.rule?.type === 'ease_fit',
  );
  if (!rule) return result(req, 'unknown', 'No published garment guidance');
  const src = sourcesOf(rule);
  const layer = String(req.value ?? ctx.layer ?? 'thick_fleece');
  if (rule.rule!.layer !== undefined && rule.rule!.layer !== layer) {
    return result(req, 'unknown', `Published guidance covers ${String(rule.rule!.layer).replace('_', ' ')} only`, src);
  }
  const chart = product.garment_measurements?.chest_cm;
  if (!chart || Object.keys(chart).length === 0) {
    return result(req, 'unknown', 'No approved garment measurements', src);
  }
  const ask = 'Chest measurement needed to apply the approved sample fit rule';
  // A supplied measurement is applied in enriched and service modes alike (basic never reaches here).
  // Enriched mode cannot *collect* one, but it must not ignore one it was given.
  void mode;
  if (ctx.chest_measurement_cm === undefined) {
    return result(req, 'needs_shopper_input', ask, src, { missing_input: 'chest_measurement_cm' });
  }
  const fit = ctx.preferred_fit ?? 'regular';
  const easeTable = rule.rule!.ease_cm as Record<string, number>;
  const ease = easeTable[fit];
  const need = ctx.chest_measurement_cm + ease;
  const sizes = Object.entries(chart).sort((x, y) => x[1] - y[1]);
  const hit = sizes.find(([, cm]) => cm >= need);
  if (!hit) return result(req, 'not_met', `No available size provides ${need} cm garment chest`, src);
  return result(
    req,
    'met',
    `Size ${hit[0]}: garment chest ${hit[1]} cm ≥ ${need} cm required by the sample rule (${fit} fit)`,
    src,
    { size: hit[0] },
  );
}

function evaluateKnowledge(
  product: Product,
  req: Requirement,
  mode: Mode,
  ctx: ShopperContext,
  knowledge: PublishedKnowledge[],
): RequirementResult | null {
  if (req.key === 'layer') return evaluateLayer(product, req, mode, ctx, knowledge);
  if (req.key === 'alpine') {
    const lim = knowledge.find(
      (k) => k.product_id === product.id && k.requirement_key === 'alpine' && k.kind === 'limitation',
    );
    return lim
      ? result(req, 'not_met', `Published limitation: ${lim.statement}`, sourcesOf(lim))
      : result(req, 'unknown', 'Alpine suitability has not been verified');
  }
  return null;
}

function parseNeed(text: string): Requirement[] {
  const t = text.toLowerCase();
  const out: Requirement[] = [];
  const add = (key: string, value?: string | number) =>
    out.some((r) => r.key === key) || out.push({ key, label: OUTERWEAR_LABELS[key], ...(value !== undefined ? { value } : {}) });
  if (/alpine|winter climb|mountaineer/.test(t)) add('alpine');
  if (/(light|drizzle|showers?).{0,20}rain|rainy city|commute/.test(t)) add('rain_light');
  else if (/waterproof|sustained rain|downpour|wet[- ]weather|rain protection/.test(t)) add('rain_sustained');
  if (/(\d+|several|multi)[- ]?(day|days)|multi-?day|backpack|trek/.test(t) && !/\ba day\b/.test(t)) add('multiday');
  if (/helmet/.test(t)) add('helmet_compatible');
  if (/pack(s|able)? (small|into)|packable|packs small/.test(t)) add('packable');
  if (/fleece|layer(ing)? over|over a (thick|heavy)/.test(t)) add('layer', 'thick_fleece');
  return out;
}

export const outerwear: CategoryModule = {
  id: 'outerwear_rain_shells',
  label: 'Outerwear · rain shells',
  requirementLabels: OUTERWEAR_LABELS,
  basicFact,
  evaluateKnowledge,
  parseNeed,
  shopperQuestion(missing) {
    return missing === 'chest_measurement_cm'
      ? "What's your chest measurement in cm, and do you prefer a regular or roomy fit? It's used to pick a size that layers over your fleece."
      : `Could you share your ${missing.replace(/_/g, ' ')}?`;
  },
  askFor(missing) {
    return missing === 'chest_measurement_cm'
      ? 'Ask the shopper for their chest measurement (cm) and preferred fit'
      : `Ask the shopper for ${missing.replace(/_/g, ' ')}`;
  },
};
