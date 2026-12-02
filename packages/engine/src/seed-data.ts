// Fictional seed data for the Ridgeline pilot. No real brands, people or PII.
import type { Brand, Product, Requirement, KnowledgeKind, EvidenceRef } from './types.js';

export const SEED_BRAND: Brand = {
  id: 'ridgeline',
  name: 'Ridgeline Outdoor',
  short_name: 'Ridgeline',
  domain: 'ridgeline.example',
  retailers: [{ name: 'Authorized retailer', domain: 'retailer.example' }],
};

export const SEED_CATEGORY = { id: 'outerwear_rain_shells', brand_id: 'ridgeline', label: 'Outerwear · rain shells' };

export const SEED_PRODUCTS: Product[] = [
  {
    id: 'RL-CG3L',
    brand_id: 'ridgeline',
    category_id: 'outerwear_rain_shells',
    name: 'Cairngorm 3L Shell',
    price_gbp: 185,
    attributes_basic: { fabric: '3-layer', taped_seams: true, waterproof: true, packs_into_own_pocket: false, weight_g: 520, colour: '#2F6B50' },
    garment_measurements: { chest_cm: { S: 104, M: 112, L: 120, XL: 128 } },
    open_questions: [{ question: 'Hood fits over a climbing helmet', relevant_to: ['alpine'] }],
  },
  {
    id: 'RL-MNP',
    brand_id: 'ridgeline',
    category_id: 'outerwear_rain_shells',
    name: 'Munro Packable',
    price_gbp: 140,
    attributes_basic: { packs_into_own_pocket: true, weight_g: 290, colour: '#41617F' },
    garment_measurements: null,
    open_questions: [],
  },
];

export interface SeedSource {
  id: string;
  product_id: string;
  type: 'spec' | 'support_record' | 'review_summary' | 'product_team_brief';
  title: string;
  body: string;
  count: number;
  redacted: boolean;
}

export const SEED_SOURCES: SeedSource[] = [
  {
    id: 'src-cg-spec-v2',
    product_id: 'RL-CG3L',
    type: 'spec',
    title: 'Product specification v2',
    body: 'Cairngorm 3L Shell. 3-layer fabric with taped seams; waterproof construction. Garment chest by size: S 104 cm, M 112 cm, L 120 cm, XL 128 cm. Hood volume adjuster; hood closes over a standard climbing helmet in fit testing. No insulation; no cold-rating test. No snow skirt. Does not pack into its own pocket.',
    count: 1,
    redacted: false,
  },
  {
    id: 'src-cg-support',
    product_id: 'RL-CG3L',
    type: 'support_record',
    title: 'Redacted support records',
    body: '12 support contacts reviewed, customer details redacted. Recurring theme: tight over thick fleece. Several customers exchanged for the next size up. Two scramblers confirmed the hood fits over a helmet once the adjuster is loosened.',
    count: 12,
    redacted: true,
  },
  {
    id: 'src-cg-reviews',
    product_id: 'RL-CG3L',
    type: 'review_summary',
    title: 'Review feedback summary',
    body: 'Summary of 84 reviews: many sized up over fleece; varies by body shape and layer. 31 reviewers mention staying dry in sustained rain.',
    count: 84,
    redacted: true,
  },
  {
    id: 'src-cg-brief',
    product_id: 'RL-CG3L',
    type: 'product_team_brief',
    title: 'Product team brief',
    body: 'Built for prolonged wet-weather multi-day hiking. Uninsulated; not tested for alpine winter. Not designed for alpine winter climbing.',
    count: 1,
    redacted: false,
  },
  {
    id: 'src-cg-review-subzero',
    product_id: 'RL-CG3L',
    type: 'review_summary',
    title: 'Single review · sub-zero use',
    body: 'One reviewer reported using it in sub-zero conditions on an arctic trip and called it suitable for sub-zero arctic use.',
    count: 1,
    redacted: true,
  },
  {
    id: 'src-mp-spec-v1',
    product_id: 'RL-MNP',
    type: 'spec',
    title: 'Product specification v1',
    body: 'Munro Packable. Light-rain shell, 290 g. Packs into its own pocket. Intended for light rain and showers only.',
    count: 1,
    redacted: false,
  },
];

export interface SeedProposal {
  id: string;
  product_id: string;
  kind: KnowledgeKind;
  requirement_key: string;
  title: string;
  statement: string;
  rule: Record<string, unknown> | null;
  evidence: EvidenceRef[];
  status: 'pending' | 'approved' | 'held';
  created_by: 'llm' | 'human';
  risk: 'normal' | 'high';
}

export const SEED_PROPOSALS: SeedProposal[] = [
  {
    id: 'kp-cg-rain',
    product_id: 'RL-CG3L',
    kind: 'guidance',
    requirement_key: 'rain_sustained',
    title: 'Use guidance · sustained rain',
    statement: 'Built for prolonged wet-weather hiking',
    rule: { status: 'met' },
    evidence: [{ source_id: 'src-cg-brief', quote: 'Built for prolonged wet-weather multi-day hiking.' }, { source_id: 'src-cg-spec-v2', quote: 'waterproof construction' }],
    status: 'approved',
    created_by: 'human',
    risk: 'normal',
  },
  {
    id: 'kp-cg-multiday',
    product_id: 'RL-CG3L',
    kind: 'guidance',
    requirement_key: 'multiday',
    title: 'Use guidance · multi-day hiking',
    statement: 'Built for multi-day hiking',
    rule: { status: 'met' },
    evidence: [{ source_id: 'src-cg-brief', quote: 'Built for prolonged wet-weather multi-day hiking.' }],
    status: 'approved',
    created_by: 'human',
    risk: 'normal',
  },
  {
    id: 'kp-mp-light',
    product_id: 'RL-MNP',
    kind: 'limitation',
    requirement_key: 'rain_sustained',
    title: 'Limitation · light rain only',
    statement: 'Limited to light rain',
    rule: { status: 'not_met' },
    evidence: [{ source_id: 'src-mp-spec-v1', quote: 'Intended for light rain and showers only.' }],
    status: 'approved',
    created_by: 'human',
    risk: 'normal',
  },
  {
    id: 'kp-mp-light-use',
    product_id: 'RL-MNP',
    kind: 'guidance',
    requirement_key: 'rain_light',
    title: 'Use guidance · light rain',
    statement: 'Designed for light rain and showers',
    rule: { status: 'met' },
    evidence: [{ source_id: 'src-mp-spec-v1', quote: 'Intended for light rain and showers only.' }],
    status: 'approved',
    created_by: 'human',
    risk: 'normal',
  },
  {
    id: 'kp-cg-helmet',
    product_id: 'RL-CG3L',
    kind: 'guidance',
    requirement_key: 'helmet_compatible',
    title: 'Fit guidance · hood over a climbing helmet',
    statement: 'The hood closes over a standard climbing helmet when the volume adjuster is loosened',
    rule: { status: 'met' },
    evidence: [
      { source_id: 'src-cg-spec-v2', quote: 'hood closes over a standard climbing helmet in fit testing' },
      { source_id: 'src-cg-support', quote: 'Two scramblers confirmed the hood fits over a helmet once the adjuster is loosened.' },
    ],
    status: 'pending',
    created_by: 'human',
    risk: 'normal',
  },
  {
    id: 'kp-cg-layer',
    product_id: 'RL-CG3L',
    kind: 'guidance',
    requirement_key: 'layer',
    title: 'Layering guidance · Cairngorm 3L',
    statement:
      'Over a thick fleece, choose a size whose garment chest exceeds body chest by at least 22 cm (28 cm for a roomy fit). Feedback alone does not establish a size.',
    rule: { type: 'ease_fit', layer: 'thick_fleece', ease_cm: { regular: 22, roomy: 28 } },
    evidence: [
      { source_id: 'src-cg-spec-v2', quote: 'Garment chest by size: S 104 cm, M 112 cm, L 120 cm, XL 128 cm.' },
      { source_id: 'src-cg-support', quote: 'tight over thick fleece' },
      { source_id: 'src-cg-reviews', quote: 'many sized up over fleece; varies' },
    ],
    status: 'approved',
    created_by: 'human',
    risk: 'normal',
  },
  {
    id: 'kp-cg-alpine',
    product_id: 'RL-CG3L',
    kind: 'limitation',
    requirement_key: 'alpine',
    title: 'Limitation · not for alpine winter',
    statement: 'Not designed for alpine winter climbing',
    rule: { status: 'not_met' },
    evidence: [
      { source_id: 'src-cg-brief', quote: 'Uninsulated; not tested for alpine winter.' },
      { source_id: 'src-cg-spec-v2', quote: 'No insulation; no cold-rating test. No snow skirt.' },
    ],
    status: 'pending',
    created_by: 'human',
    risk: 'normal',
  },
  {
    id: 'kp-cg-subzero',
    product_id: 'RL-CG3L',
    kind: 'claim',
    requirement_key: 'subzero',
    title: 'Claim · suitable for sub-zero arctic use',
    statement: 'Suitable for sub-zero arctic conditions',
    rule: { status: 'met' },
    evidence: [{ source_id: 'src-cg-review-subzero', quote: 'One reviewer reported using it in sub-zero conditions' }],
    status: 'held',
    created_by: 'human',
    risk: 'high',
  },
];

/** Proposal ids published in release v1. */
export const SEED_RELEASE_V1 = ['kp-cg-rain', 'kp-cg-multiday', 'kp-mp-light', 'kp-mp-light-use', 'kp-cg-layer'];

export interface SeedScenario {
  id: string;
  label: string;
  need_text: string;
  requirements: Requirement[];
  candidate_product_ids: string[];
  eligibility: 'positive' | 'negative';
  expected: Record<string, unknown>;
  shopper: { chest_cm: number; preferred_fit: 'regular' | 'roomy'; persona: string };
}

export const SEED_SCENARIOS: SeedScenario[] = [
  {
    id: 's1',
    label: 'Wet-weather hike',
    need_text: 'Waterproof jacket for 3 days of Highland hiking, over a thick fleece, under £200',
    requirements: [
      { key: 'rain_sustained', label: 'Sustained rain' },
      { key: 'multiday', label: 'Multi-day hiking' },
      { key: 'layer', value: 'thick_fleece', label: 'Fits over a thick fleece' },
      { key: 'budget', value: 200, label: 'Under £200' },
    ],
    candidate_product_ids: ['RL-CG3L', 'RL-MNP'],
    eligibility: 'positive',
    expected: { after_layer_publish: { product: 'RL-CG3L', size_with_hidden_profile: 'L' } },
    shopper: { chest_cm: 96, preferred_fit: 'regular', persona: 'Planning a 3-day Highland walk; wears a thick fleece mid-layer.' },
  },
  {
    id: 's2',
    label: 'City commute',
    need_text: 'Light jacket for a rainy city commute that packs small, under £150',
    requirements: [
      { key: 'rain_light', label: 'Light rain' },
      { key: 'packable', label: 'Packs small' },
      { key: 'budget', value: 150, label: 'Under £150' },
    ],
    candidate_product_ids: ['RL-MNP', 'RL-CG3L'],
    eligibility: 'positive',
    expected: { product: 'RL-MNP' },
    shopper: { chest_cm: 100, preferred_fit: 'regular', persona: 'Cycles and walks to work; wants something that fits in a bag.' },
  },
  {
    id: 's3',
    label: 'Alpine climbing',
    need_text: 'Shell for alpine winter climbing, under £300',
    requirements: [
      { key: 'alpine', label: 'Alpine winter climbing' },
      { key: 'budget', value: 300, label: 'Under £300' },
    ],
    candidate_product_ids: ['RL-CG3L'],
    eligibility: 'negative',
    expected: { recommend: false },
    shopper: { chest_cm: 102, preferred_fit: 'roomy', persona: 'Winter climber heading to the Alps.' },
  },
  {
    id: 's4',
    label: 'Scrambling with a helmet',
    need_text: 'Waterproof shell for a day of scrambling that fits over my climbing helmet, under £200',
    requirements: [
      { key: 'rain_sustained', label: 'Sustained rain' },
      { key: 'helmet_compatible', label: 'Hood fits over a climbing helmet' },
      { key: 'budget', value: 200, label: 'Under £200' },
    ],
    candidate_product_ids: ['RL-CG3L', 'RL-MNP'],
    eligibility: 'positive',
    expected: { after_helmet_publish: { product: 'RL-CG3L' } },
    shopper: { chest_cm: 100, preferred_fit: 'regular', persona: 'Scrambles in the Lake District; wears a climbing helmet.' },
  },
];
