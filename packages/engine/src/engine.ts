import type {
  Brand,
  CategoryModule,
  DecisionResponse,
  EvaluateInput,
  KnowledgeSnapshot,
  Mode,
  Product,
  ProductEvaluation,
  ProductStatus,
  Requirement,
  RequirementResult,
  ShopperContext,
} from './types.js';
import { outerwear } from './categories/outerwear.js';
import { shopperSummary, summaryText } from './narrative.js';

export const CATEGORY_MODULES: Record<string, CategoryModule> = { [outerwear.id]: outerwear };

export function categoryFor(product: Product): CategoryModule {
  const m = CATEGORY_MODULES[product.category_id];
  if (!m) throw new Error(`No category rule module for ${product.category_id}`);
  return m;
}

export const STATUS_RANK: Record<ProductStatus, number> = {
  verified_match: 0,
  needs_clarification: 1,
  unverified: 2,
  not_suitable: 3,
};

/** Parse a budget out of free text ("under £200"). Category independent. */
export function parseBudget(text: string): number | undefined {
  const m = text.match(/(?:under|below|less than|max(?:imum)?|up to|≤)\s*£\s?(\d+(?:\.\d+)?)/i) ?? text.match(/£\s?(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : undefined;
}

export function requirementsFromNeed(text: string, category: CategoryModule): Requirement[] {
  const reqs = category.parseNeed(text);
  const budget = parseBudget(text);
  if (budget !== undefined) reqs.push({ key: 'budget', value: budget, label: `Under £${budget}` });
  return reqs;
}

export function evaluateRequirement(
  product: Product,
  req: Requirement,
  mode: Mode,
  context: ShopperContext,
  knowledge: KnowledgeSnapshot,
): RequirementResult {
  if (req.key === 'budget') {
    const max = Number(req.value);
    return product.price_gbp <= max
      ? { key: req.key, label: req.label, status: 'met', reason: `£${product.price_gbp} is within budget`, source_ids: [`${product.id}:basic_record`] }
      : { key: req.key, label: req.label, status: 'not_met', reason: `£${product.price_gbp} is over budget`, source_ids: [`${product.id}:basic_record`] };
  }
  const category = categoryFor(product);
  const fact = category.basicFact(product, req);
  if (fact) return fact;
  if (mode === 'basic') {
    return { key: req.key, label: req.label, status: 'unknown', reason: 'Not established in the basic record', source_ids: [] };
  }
  const items = knowledge.items.filter((k) => k.product_id === product.id);
  const specific = category.evaluateKnowledge(product, req, mode, context, items);
  if (specific) return specific;
  const pub = items.find((k) => k.requirement_key === req.key && (k.rule?.status === 'met' || k.rule?.status === 'not_met'));
  if (!pub) return { key: req.key, label: req.label, status: 'unknown', reason: 'No published evidence', source_ids: [] };
  const sources = [pub.id, ...new Set(pub.evidence.map((e) => e.source_id))];
  return pub.rule!.status === 'met'
    ? { key: req.key, label: req.label, status: 'met', reason: `Published brand guidance: ${pub.statement}`, source_ids: sources }
    : { key: req.key, label: req.label, status: 'not_met', reason: `Published limitation: ${pub.statement}`, source_ids: sources };
}

export function productVerdict(results: RequirementResult[]): ProductStatus {
  if (results.some((r) => r.status === 'not_met')) return 'not_suitable';
  if (results.some((r) => r.status === 'unknown')) return 'unverified';
  if (results.some((r) => r.status === 'needs_shopper_input')) return 'needs_clarification';
  return 'verified_match';
}

export function evaluateProduct(
  product: Product,
  requirements: Requirement[],
  mode: Mode,
  context: ShopperContext,
  knowledge: KnowledgeSnapshot,
): ProductEvaluation {
  const results = requirements.map((r) => evaluateRequirement(product, r, mode, context, knowledge));
  const status = productVerdict(results);
  const size = results.find((r) => r.size)?.size;
  return { product, status, results, ...(size && status === 'verified_match' ? { size } : {}) };
}

/** Evaluate and rank: verified < clarification < unverified < not suitable. Stable for ties. */
export function evaluate(input: EvaluateInput): ProductEvaluation[] {
  return input.products
    .map((p, i) => ({ e: evaluateProduct(p, input.requirements, input.mode, input.context, input.knowledge), i }))
    .sort((a, b) => STATUS_RANK[a.e.status] - STATUS_RANK[b.e.status] || a.i - b.i)
    .map((x) => x.e);
}

export interface Framing {
  brand: Brand;
  /** false for scenarios where no product should be recommended (negative eligibility). */
  positive?: boolean;
}

/** One-line, shopper-safe summary. Copy for negative scenarios is fixed by the brief. */
export function headline(evals: ProductEvaluation[], framing: Framing): string {
  const top = evals[0];
  const brand = framing.brand.short_name;
  if (!top) return `No ${brand} products match this need.`;
  const positive = framing.positive !== false;
  switch (top.status) {
    case 'verified_match':
      return `${top.product.name}${top.size ? ` · size ${top.size}` : ''} matches the requirements checked.`;
    case 'needs_clarification':
      return `${top.product.name} meets the verified requirements. One shopper detail is needed.`;
    case 'unverified':
      return positive
        ? `${top.product.name} may fit, but suitability cannot yet be verified.`
        : `No verified suitable ${brand} product; relevant suitability remains unknown.`;
    case 'not_suitable': {
      if (!positive) return 'Not suitable: an approved limitation conflicts with the requirement.';
      const reason = top.results.find((r) => r.status === 'not_met')!.reason;
      return `Not suitable: ${reason.charAt(0).toLowerCase()}${reason.slice(1)}.`;
    }
  }
}

/** Shopper-facing next step for the agent. Never asks the shopper to do brand work. */
export function nextStep(top: ProductEvaluation | undefined, mode: Mode): string {
  if (!top) return 'Tell the shopper no products in this catalog match; offer to broaden the search';
  if (mode !== 'service') {
    return top.status === 'verified_match'
      ? 'All stated requirements are supported by available data'
      : 'The host can ask its shopper; this mode does not call the brand service';
  }
  switch (top.status) {
    case 'verified_match':
      return 'Present the recommendation and purchase routes';
    case 'needs_clarification': {
      const missing = top.results.find((r) => r.missing_input)!.missing_input!;
      return categoryFor(top.product).askFor(missing);
    }
    case 'unverified':
      return 'Tell the shopper suitability cannot be verified; offer alternatives';
    case 'not_suitable':
      return 'Exclude with the stated reason; offer alternatives';
  }
}

export function purchaseOptions(product: Product, brand: Brand): DecisionResponse['purchase_options'] {
  return [
    { seller: `${brand.short_name} direct`, url: `https://${brand.domain}/products/${product.id}`, availability: 'unknown' },
    ...brand.retailers.map((r) => ({ seller: r.name, url: `https://${r.domain}/products/${product.id}`, availability: 'unknown' as const })),
  ];
}

function tradeOffs(evals: ProductEvaluation[]): string[] {
  const [a, b] = evals;
  if (!a || !b) return [];
  const out: string[] = [];
  for (const ra of a.results) {
    const rb = b.results.find((r) => r.key === ra.key);
    if (!rb || ra.status === rb.status || ra.key === 'budget') continue;
    if (ra.status === 'met' || rb.status === 'met') {
      const [win, lose] = ra.status === 'met' ? [a, b] : [b, a];
      const loseStatus = (ra.status === 'met' ? rb : ra).status.replace(/_/g, ' ');
      out.push(`${ra.label}: ${win.product.name} meets it; ${lose.product.name} is ${loseStatus}.`);
    }
  }
  if (a.product.price_gbp !== b.product.price_gbp) {
    const [cheap, dear] = a.product.price_gbp < b.product.price_gbp ? [a, b] : [b, a];
    out.push(`${cheap.product.name} costs £${dear.product.price_gbp - cheap.product.price_gbp} less than ${dear.product.name}.`);
  }
  return out;
}

export interface BuildOptions extends Framing {
  knowledge: KnowledgeSnapshot;
  mode: Mode;
  /** Force purchase options for a specific product (get_purchase_options). */
  purchaseFor?: Product;
}

export function buildDecisionResponse(evals: ProductEvaluation[], opts: BuildOptions): DecisionResponse {
  const top = evals[0];
  const rows = top?.results ?? [];
  const known = rows.filter((r) => r.status === 'met' || r.status === 'not_met');
  const unknown = rows.filter((r) => r.status === 'unknown').map((r) => r.label);
  const keys = new Set(rows.map((r) => r.key));
  const openQs = opts.mode === 'service' ? (top?.product.open_questions ?? []).filter((q) => q.relevant_to.some((k) => keys.has(k))).map((q) => q.question) : [];
  const buyable = opts.purchaseFor ?? (top?.status === 'verified_match' ? top.product : undefined);
  return {
    catalog_scope: `${opts.brand.name} (fictional) · brand catalog only, not a market-wide ranking`,
    knowledge_version: `v${opts.knowledge.version}`,
    candidates: evals.map((e) => ({ id: e.product.id, name: e.product.name, status: e.status, size: e.size ?? null })),
    requirements_met: rows.filter((r) => r.status === 'met').map((r) => r.label),
    requirements_not_met: rows.filter((r) => r.status === 'not_met').map((r) => ({ requirement: r.label, reason: r.reason })),
    missing_user_inputs: [...new Set(rows.filter((r) => r.missing_input).map((r) => r.missing_input!))],
    unknown_product_facts: [...unknown, ...openQs.filter((q) => !unknown.includes(q))],
    trade_offs: tradeOffs(evals),
    evidence: known.map((r) => ({ requirement: r.label, basis: r.reason, source_ids: r.source_ids })),
    purchase_options: buyable ? purchaseOptions(buyable, opts.brand) : [],
    freshness: {
      knowledge: `Published release v${opts.knowledge.version} · ${opts.knowledge.published_at}`,
      offers: 'No live inventory connection · stock and delivery unknown',
    },
    next_step: nextStep(top, opts.mode),
  };
}

/** Plain-text fallback for hosts that cannot render the decision card. */
export function textFallback(evals: ProductEvaluation[], res: DecisionResponse, framing: Framing): string {
  // Leads with the same shopper summary the interactive card shows, so both renderings agree.
  const lines = [summaryText(shopperSummary(evals, framing)), '', 'Details:'];
  for (const e of evals) {
    lines.push(`${e.product.name} (£${e.product.price_gbp}) — ${e.status.replace(/_/g, ' ')}${e.size ? `, size ${e.size}` : ''}`);
    for (const r of e.results) lines.push(`  • ${r.label}: ${r.status.replace(/_/g, ' ')} — ${r.reason}`);
  }
  if (res.missing_user_inputs.length) lines.push('', `Shopper input needed: ${res.missing_user_inputs.join(', ')}`);
  if (res.unknown_product_facts.length) lines.push(`Not known: ${res.unknown_product_facts.join('; ')}`);
  if (res.purchase_options.length) lines.push(`Purchase routes (demo links, availability unknown): ${res.purchase_options.map((p) => p.seller).join(', ')}`);
  lines.push(`Next step: ${res.next_step}`, `Scope: ${res.catalog_scope}. Knowledge ${res.knowledge_version}.`);
  return lines.join('\n');
}
