// Shared, category-independent types for the DaVinci decision engine.
// No I/O lives in this package: everything is a pure function of its inputs.

export type Mode = 'basic' | 'enriched' | 'service';
export const MODES: Mode[] = ['basic', 'enriched', 'service'];

export type RequirementStatus = 'met' | 'needs_shopper_input' | 'unknown' | 'not_met';
export type ProductStatus = 'verified_match' | 'needs_clarification' | 'unverified' | 'not_suitable';

/** Shared requirement shape used by every tool, whatever the category. */
export interface Requirement {
  key: string;
  value?: string | number;
  label: string;
}

export type PreferredFit = 'regular' | 'roomy';

export interface ShopperContext {
  chest_measurement_cm?: number;
  preferred_fit?: PreferredFit;
  layer?: string;
}

export interface Product {
  id: string;
  brand_id: string;
  category_id: string;
  name: string;
  price_gbp: number;
  /** Facts from the brand's starting product record. Usable in every mode. */
  attributes_basic: Record<string, unknown>;
  /** Garment measurements, e.g. { chest_cm: { S: 104, M: 112 } }. */
  garment_measurements: { chest_cm?: Record<string, number> } | null;
  /**
   * Product questions the brand has never answered (e.g. helmet hood fit). Each is only reported
   * when the shopper's requirements make it relevant, so unrelated unknowns never block a decision.
   */
  open_questions?: { question: string; relevant_to: string[] }[];
}

export interface Brand {
  id: string;
  name: string;
  short_name: string;
  domain: string;
  retailers: { name: string; domain: string }[];
}

export interface EvidenceRef {
  source_id: string;
  quote: string;
}

export type KnowledgeKind = 'guidance' | 'limitation' | 'claim';

/** A brand-approved AND published knowledge item. Drafts never reach the engine. */
export interface PublishedKnowledge {
  id: string;
  product_id: string;
  kind: KnowledgeKind;
  requirement_key: string;
  statement: string;
  rule: Record<string, unknown> | null;
  evidence: EvidenceRef[];
}

export interface KnowledgeSnapshot {
  version: number;
  published_at: string;
  items: PublishedKnowledge[];
}

export interface RequirementResult {
  key: string;
  label: string;
  status: RequirementStatus;
  reason: string;
  source_ids: string[];
  size?: string;
  missing_input?: string;
}

export interface ProductEvaluation {
  product: Product;
  status: ProductStatus;
  results: RequirementResult[];
  size?: string;
}

export interface EvaluateInput {
  products: Product[];
  requirements: Requirement[];
  mode: Mode;
  context: ShopperContext;
  knowledge: KnowledgeSnapshot;
}

/** Shared response contract returned by every MCP tool (structuredContent). */
export interface DecisionResponse {
  catalog_scope: string;
  knowledge_version: string;
  candidates: { id: string; name: string; status: ProductStatus; size: string | null }[];
  requirements_met: string[];
  requirements_not_met: { requirement: string; reason: string }[];
  missing_user_inputs: string[];
  unknown_product_facts: string[];
  trade_offs: string[];
  evidence: { requirement: string; basis: string; source_ids: string[] }[];
  purchase_options: { seller: string; url: string; availability: 'unknown' }[];
  freshness: { knowledge: string; offers: string };
  next_step: string;
}

/** Category rule module. Outerwear-specific logic lives behind this interface. */
export interface CategoryModule {
  id: string;
  label: string;
  requirementLabels: Record<string, string>;
  /** Facts derivable from the basic product record. Return null when the record says nothing. */
  basicFact(product: Product, req: Requirement): RequirementResult | null;
  /**
   * Category-specific evaluation from published knowledge. Return null to fall back to the
   * generic published claim/limitation lookup.
   */
  evaluateKnowledge(
    product: Product,
    req: Requirement,
    mode: Mode,
    context: ShopperContext,
    knowledge: PublishedKnowledge[],
  ): RequirementResult | null;
  /** Deterministic keyword parser so a bare need_text still maps to requirements. */
  parseNeed(text: string): Requirement[];
  /** Agent-facing next step for a missing input key. */
  askFor(missingInput: string): string;
  /** Shopper-facing question for a missing input key. */
  shopperQuestion(missingInput: string): string;
}
