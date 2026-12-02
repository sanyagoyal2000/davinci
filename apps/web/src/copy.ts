// Presentation copy for the brand workspace and shopper card. Business language, not schema language.
import type { ProductStatus, ReqStatus } from './api';

const short = (name: string) => name.replace(/ (3L Shell|Packable)$/, '');

export const QUESTION: Record<string, (product: string) => string> = {
  layer: (p) => `Can the ${short(p)} fit over a thick fleece?`,
  alpine: (p) => `Is the ${short(p)} suitable for alpine winter climbing?`,
  subzero: (p) => `Is the ${short(p)} suitable for sub-zero arctic use?`,
  rain_sustained: (p) => `Will the ${short(p)} stay dry in sustained rain?`,
  rain_light: (p) => `Is the ${short(p)} right for light rain?`,
  multiday: (p) => `Is the ${short(p)} built for multi-day hiking?`,
  packable: (p) => `Does the ${short(p)} pack small?`,
};
export const questionFor = (key: string, product: string) => (QUESTION[key] ?? ((p: string) => `What should shoppers know about the ${short(p)}?`))(product);

export const WHY: Record<string, string> = {
  layer: 'Hikers who layer a thick fleece need a size before they buy. Without approved guidance the assistant can only say the fit is unconfirmed, and the decision stalls.',
  alpine: 'Shoppers planning winter climbs deserve a clear answer. Without an approved limitation, agents can only say suitability is unknown.',
  subzero: 'An unsupported warmth claim could send shoppers into unsafe conditions, and once published it would reach every agent that consults Ridgeline.',
  rain_sustained: 'Sustained-rain use is the core of most hiking requests: it decides whether a product is considered at all.',
  multiday: 'Multi-day trips need confidence that the shell is built for days of use, not an afternoon.',
};

export const QUALIFICATIONS: Record<string, string[]> = {
  layer: ['Sample fit rule for this pilot, derived from approved garment measurements.', 'Review and support feedback supports the rule but never sets a size on its own.'],
  alpine: ['States what the product is not designed for; it does not rate other uses.'],
  subzero: ['Supported only by a single review; there is no test evidence.'],
};

export const KIND_LABEL: Record<string, string> = { guidance: 'Use guidance', limitation: 'Limitation', claim: 'Product claim' };

/** Plain-language requirement status for shoppers. */
export const REQ_PLAIN: Record<ReqStatus, [string, string]> = {
  met: ['Confirmed', 'b-ok'],
  needs_shopper_input: ['Needs your detail', 'b-clar'],
  unknown: ['Not confirmed', 'b-unk'],
  not_met: ["Doesn't match", 'b-no'],
};

export const STATUS_PLAIN: Record<ProductStatus, [string, string]> = {
  verified_match: ['Matches', 'b-ok'],
  needs_clarification: ['Size to confirm', 'b-clar'],
  unverified: ['Not yet confirmed', 'b-unk'],
  not_suitable: ['Not for this request', 'b-no'],
};

export const PRODUCT_IMAGE: Record<string, string> = {
  'RL-CG3L': '/products/cairngorm-3l-shell.svg',
  'RL-MNP': '/products/munro-packable.svg',
};

export const plainReason = (s: string) => s.replace(/^(Published brand guidance|Published limitation|Product record): /, '');
