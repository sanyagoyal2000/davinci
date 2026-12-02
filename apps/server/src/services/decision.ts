import { z } from 'zod';
import {
  CATEGORY_MODULES,
  MEASUREMENT_RANGE,
  buildDecisionResponse,
  evaluate,
  headline,
  requirementsFromNeed,
  shopperSummary,
  type ShopperSummary,
  textFallback,
  type DecisionResponse,
  type Mode,
  type Product,
  type ProductEvaluation,
  type Requirement,
  type ShopperContext,
} from '@davinci/engine';
import type { Db } from '../db/client.js';
import { getBrand, getProducts, getScenario, snapshot } from './knowledge.js';

// ---------- Shared, category-independent tool contracts ----------

export const RequirementInput = z
  .object({
    key: z.string().min(1).max(64).describe('Requirement key, e.g. rain_sustained, multiday, layer, budget'),
    value: z.union([z.string().max(64), z.number()]).optional().describe('Optional value, e.g. "thick_fleece" for layer or 200 for budget'),
    label: z.string().max(120).optional().describe('Human-readable label'),
  })
  .strict();

export const ShopperContextInput = z
  .object({
    chest_measurement_cm: z.number().min(MEASUREMENT_RANGE.min).max(MEASUREMENT_RANGE.max).optional().describe('Shopper body chest measurement in cm (70–140)'),
    preferred_fit: z.enum(['regular', 'roomy']).optional(),
    layer: z.string().max(40).optional().describe('What the shopper wears underneath, e.g. thick_fleece'),
  })
  .strict();

const Budget = z.object({ amount: z.number().positive().max(100000), currency: z.literal('GBP') }).strict();
const Market = z.enum(['GB']).describe('Only the GB market is represented in this pilot');
const Category = z.enum(['outerwear_rain_shells']);
const ScenarioId = z.string().max(16).describe('Console shortcut: a pilot scenario id (s1, s2, s3)');

export const TOOL_INPUTS = {
  find_products_for_need: z
    .object({
      need_text: z.string().max(500).optional(),
      requirements: z.array(RequirementInput).max(12).optional(),
      budget: Budget.optional(),
      market: Market.optional(),
      category: Category.optional(),
      scenario_id: ScenarioId.optional(),
    })
    .strict(),
  evaluate_product_requirements: z
    .object({
      product_id: z.string().max(32).optional(),
      requirements: z.array(RequirementInput).max(12).optional(),
      shopper_context: ShopperContextInput.optional(),
      scenario_id: ScenarioId.optional(),
    })
    .strict(),
  compare_products: z
    .object({
      product_ids: z.array(z.string().max(32)).min(2).max(5),
      criteria: z.array(RequirementInput).max(12).optional(),
      shopper_context: ShopperContextInput.optional(),
      scenario_id: ScenarioId.optional(),
    })
    .strict(),
  get_purchase_options: z
    .object({
      product_id: z.string().max(32),
      size: z.string().max(8).optional(),
      market: Market.optional(),
    })
    .strict(),
} as const;

export type ToolName = keyof typeof TOOL_INPUTS;
export const TOOL_NAMES = Object.keys(TOOL_INPUTS) as ToolName[];

export const DecisionResponseSchema = z.object({
  catalog_scope: z.string(),
  knowledge_version: z.string(),
  candidates: z.array(z.object({ id: z.string(), name: z.string(), status: z.enum(['verified_match', 'needs_clarification', 'unverified', 'not_suitable']), size: z.string().nullable() })),
  requirements_met: z.array(z.string()),
  requirements_not_met: z.array(z.object({ requirement: z.string(), reason: z.string() })),
  missing_user_inputs: z.array(z.string()),
  unknown_product_facts: z.array(z.string()),
  trade_offs: z.array(z.string()),
  evidence: z.array(z.object({ requirement: z.string(), basis: z.string(), source_ids: z.array(z.string()) })),
  purchase_options: z.array(z.object({ seller: z.string(), url: z.string(), availability: z.literal('unknown') })),
  freshness: z.object({ knowledge: z.string(), offers: z.string() }),
  next_step: z.string(),
});

const SCOPE = 'Ridgeline brand catalog only, not a market-wide ranking. Uses brand-approved, published knowledge; a deterministic rule engine decides suitability.';

export const TOOL_DESCRIPTIONS: Record<ToolName, string> = {
  find_products_for_need: `Find candidate products for a shopper's stated need. ${SCOPE} Pass need_text and/or structured requirements. Returns ranked candidates with statuses (verified_match, needs_clarification, unverified, not_suitable), separating missing shopper information (missing_user_inputs) from missing product evidence (unknown_product_facts).`,
  evaluate_product_requirements: `Evaluate one product (or the candidates for a need) against requirements, using any shopper context you have (e.g. chest measurement and preferred fit). ${SCOPE} Call again after the shopper answers a missing_user_inputs question. A size is only suggested from approved garment measurements plus an explicit fit rule.`,
  compare_products: `Compare two or more products in this brand's catalog on the same criteria. ${SCOPE} Returns per-product statuses and trade-offs.`,
  get_purchase_options: `Return demo purchase routes (brand site and authorized retailer) for a product. ${SCOPE} Stock, price changes and delivery are unknown; no order can be placed.`,
};

export class ToolInputError extends Error {}

export interface ToolOutcome {
  structured: DecisionResponse;
  text: string;
  headline: string;
  evaluations: ProductEvaluation[];
  release: number;
  scenario?: { id: string; label: string; need_text: string };
  context: ShopperContext;
  requirements: Requirement[];
  products: string[];
  summary: ShopperSummary;
}

function labelFor(key: string, value: unknown, labels: Record<string, string>): string {
  if (key === 'budget') return `Under £${value}`;
  return labels[key] ?? key.replace(/_/g, ' ');
}

function normaliseRequirements(reqs: z.infer<typeof RequirementInput>[], labels: Record<string, string>): Requirement[] {
  return reqs.map((r) => {
    if (r.key !== 'budget' && !labels[r.key]) {
      throw new ToolInputError(`Unknown requirement key "${r.key}". Supported: ${[...Object.keys(labels), 'budget'].join(', ')}`);
    }
    if (r.key === 'budget' && typeof r.value !== 'number') throw new ToolInputError('budget requirement needs a numeric value (GBP)');
    return { key: r.key, label: r.label ?? labelFor(r.key, r.value, labels), ...(r.value !== undefined ? { value: r.value } : {}) };
  });
}

function mergeRequirements(...lists: Requirement[][]): Requirement[] {
  const out: Requirement[] = [];
  for (const list of lists) for (const r of list) if (!out.some((x) => x.key === r.key)) out.push(r);
  return out;
}

/** Validate args and execute a research tool against the current published release. */
export function runTool(db: Db, name: string, rawArgs: unknown, mode: Mode = 'service'): ToolOutcome {
  const schema = TOOL_INPUTS[name as ToolName];
  if (!schema) throw new ToolInputError('Only public research tools are available');
  const parsed = schema.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    throw new ToolInputError(parsed.error.issues.map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; '));
  }
  const args = parsed.data as Record<string, unknown> & {
    scenario_id?: string;
    need_text?: string;
    requirements?: z.infer<typeof RequirementInput>[];
    criteria?: z.infer<typeof RequirementInput>[];
    budget?: { amount: number };
    product_id?: string;
    product_ids?: string[];
    shopper_context?: ShopperContext;
    size?: string;
  };
  const brand = getBrand(db);
  const all = getProducts(db);
  const category = CATEGORY_MODULES.outerwear_rain_shells;
  const labels = category.requirementLabels;
  const knowledge = snapshot(db);

  const scenario = args.scenario_id ? getScenario(db, args.scenario_id) : undefined;
  if (args.scenario_id && !scenario) throw new ToolInputError(`Unknown scenario_id "${args.scenario_id}"`);

  const findProduct = (id: string): Product => {
    const p = all.find((x) => x.id === id);
    if (!p) throw new ToolInputError(`Unknown product_id "${id}" in the Ridgeline catalog`);
    return p;
  };

  let products: Product[];
  let requirements: Requirement[];
  let context: ShopperContext = args.shopper_context ?? {};
  let purchaseFor: Product | undefined;

  const given = normaliseRequirements(args.requirements ?? args.criteria ?? [], labels);
  const fromNeed = args.need_text ? requirementsFromNeed(args.need_text, category) : [];
  const fromBudget: Requirement[] = args.budget ? [{ key: 'budget', value: args.budget.amount, label: `Under £${args.budget.amount}` }] : [];
  const fromScenario: Requirement[] = scenario ? scenario.requirements : [];
  requirements = mergeRequirements(given, fromBudget, fromScenario, fromNeed);

  switch (name as ToolName) {
    case 'find_products_for_need':
      if (!requirements.length) throw new ToolInputError('Provide need_text, requirements or scenario_id');
      products = scenario ? scenario.candidate_product_ids.map(findProduct) : all.filter((p) => p.category_id === category.id);
      context = {};
      break;
    case 'evaluate_product_requirements':
      if (!requirements.length) throw new ToolInputError('Provide requirements (or scenario_id)');
      products = args.product_id ? [findProduct(args.product_id)] : scenario ? scenario.candidate_product_ids.map(findProduct) : all;
      break;
    case 'compare_products':
      products = args.product_ids!.map(findProduct);
      if (!requirements.length) throw new ToolInputError('Provide criteria (or scenario_id)');
      break;
    case 'get_purchase_options': {
      const p = findProduct(args.product_id!);
      const chart = p.garment_measurements?.chest_cm;
      if (args.size && chart && !(args.size in chart)) throw new ToolInputError(`Size "${args.size}" does not exist for ${p.name}`);
      products = [p];
      requirements = [];
      purchaseFor = p;
      break;
    }
  }
  // The layer requirement can take its value from the shopper context.
  if (context.layer) requirements = requirements.map((r) => (r.key === 'layer' && r.value === undefined ? { ...r, value: context.layer } : r));

  const evaluations = evaluate({ products, requirements, mode, context, knowledge });
  const framing = { brand, positive: scenario ? scenario.eligibility === 'positive' : true };
  const structured = buildDecisionResponse(evaluations, { ...framing, knowledge, mode, purchaseFor });
  if (name === 'get_purchase_options') {
    structured.next_step = 'Show these demo purchase routes; stock, delivery and current price are not verified';
  }
  const head = name === 'get_purchase_options' ? `Purchase routes for ${products[0].name} (demo links; availability unknown).` : headline(evaluations, framing);
  return {
    structured,
    text: name === 'get_purchase_options' ? `${head}\n${structured.purchase_options.map((o) => `• ${o.seller}: ${o.url}`).join('\n')}` : textFallback(evaluations, structured, framing),
    headline: head,
    evaluations,
    release: knowledge.version,
    scenario: scenario && { id: scenario.id, label: scenario.label, need_text: scenario.need_text },
    context,
    requirements,
    products: products.map((p) => p.id),
    summary: shopperSummary(evaluations, framing),
  };
}

/** Compact per-candidate detail for the decision card (tool result _meta, not part of the contract). */
export function cardDetail(o: ToolOutcome) {
  return {
    headline: o.headline,
    summary: o.summary,
    scenario: o.scenario ?? null,
    shopper_context: o.context,
    requirements: o.requirements,
    product_ids: o.products,
    release: o.release,
    evaluations: o.evaluations.map((e) => ({
      id: e.product.id,
      name: e.product.name,
      price_gbp: e.product.price_gbp,
      colour: (e.product.attributes_basic.colour as string) ?? '#2F6B50',
      weight_g: (e.product.attributes_basic.weight_g as number) ?? null,
      status: e.status,
      size: e.size ?? null,
      results: e.results.map((r) => ({ key: r.key, label: r.label, status: r.status, reason: r.reason })),
    })),
  };
}
