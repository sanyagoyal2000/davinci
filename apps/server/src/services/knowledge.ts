import { desc, eq } from 'drizzle-orm';
import {
  buildDecisionResponse,
  evaluate,
  headline,
  shopperSummary,
  summaryText,
  type Brand,
  type KnowledgeSnapshot,
  type Product,
  type ProductStatus,
  type PublishedKnowledge,
  type ShopperContext,
} from '@davinci/engine';
import type { Db } from '../db/client.js';
import * as t from '../db/schema.js';

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const now = () => new Date().toISOString();

export type ProposalRow = typeof t.proposals.$inferSelect;
export type ScenarioRow = typeof t.scenarios.$inferSelect;

export function getBrand(db: Db): Brand {
  const b = db.select().from(t.brands).get();
  if (!b) throw new HttpError(500, 'Brand not seeded');
  return b;
}

export function getProducts(db: Db): Product[] {
  return db.select().from(t.products).all();
}

export function getProduct(db: Db, id: string): Product | undefined {
  return db.select().from(t.products).where(eq(t.products.id, id)).get();
}

export function getScenarios(db: Db) {
  const profiles = db.select().from(t.shopperProfiles).all();
  return db.select().from(t.scenarios).all().map((s) => ({ ...s, shopper: profiles.find((p) => p.scenario_id === s.id)! }));
}

export function getScenario(db: Db, id: string) {
  return getScenarios(db).find((s) => s.id === id);
}

export function getSources(db: Db, productId?: string) {
  const all = db.select().from(t.sources).all();
  return productId ? all.filter((s) => s.product_id === productId) : all;
}

export function currentRelease(db: Db) {
  const r = db.select().from(t.releases).orderBy(desc(t.releases.version)).limit(1).get();
  if (!r) throw new HttpError(500, 'No release');
  return r;
}

export function listReleases(db: Db) {
  return db.select().from(t.releases).orderBy(desc(t.releases.version)).all();
}

export function toKnowledge(p: ProposalRow): PublishedKnowledge {
  return { id: p.id, product_id: p.product_id, kind: p.kind, requirement_key: p.requirement_key, statement: p.statement, rule: p.rule, evidence: p.evidence };
}

/** Only PUBLISHED knowledge (current release) reaches any channel. */
export function snapshot(db: Db, extraProposalIds: string[] = [], excludeIds: string[] = []): KnowledgeSnapshot {
  const rel = currentRelease(db);
  const ids = new Set([...rel.published_proposal_ids, ...extraProposalIds].filter((id) => !excludeIds.includes(id)));
  const rows = db.select().from(t.proposals).all().filter((p) => ids.has(p.id));
  return { version: rel.version, published_at: rel.created_at, items: rows.map(toKnowledge) };
}

export function audit(db: Db, action: string, message: string, target: string | null = null, actor = 'brand_portal') {
  db.insert(t.auditLog).values({ at: now(), actor, action, target, release_version: currentRelease(db).version, message }).run();
}

export function listAudit(db: Db, limit = 50) {
  return db.select().from(t.auditLog).orderBy(desc(t.auditLog.id)).limit(limit).all();
}

export function listProposals(db: Db) {
  const published = new Set(currentRelease(db).published_proposal_ids);
  return db.select().from(t.proposals).all().map((p) => ({
    ...p,
    published: published.has(p.id),
    /** Approved but not yet in a release: a draft change awaiting publish. */
    staged: p.status === 'approved' && !published.has(p.id),
  }));
}

function getProposal(db: Db, id: string): ProposalRow {
  const p = db.select().from(t.proposals).where(eq(t.proposals.id, id)).get();
  if (!p) throw new HttpError(404, `Unknown proposal ${id}`);
  return p;
}

export function approveProposal(db: Db, id: string) {
  const p = getProposal(db, id);
  if (p.risk === 'high') throw new HttpError(409, p.risk_reason ?? 'High-risk claims cannot be approved.');
  if (p.status !== 'approved') {
    db.update(t.proposals).set({ status: 'approved' }).where(eq(t.proposals.id, id)).run();
    audit(db, 'approve', `Approved “${p.title}” · draft until published`, id);
  }
  return listProposals(db).find((x) => x.id === id)!;
}

export function holdProposal(db: Db, id: string) {
  const p = getProposal(db, id);
  if (currentRelease(db).published_proposal_ids.includes(id)) throw new HttpError(409, 'Published knowledge must be revoked, not held.');
  db.update(t.proposals).set({ status: 'held' }).where(eq(t.proposals.id, id)).run();
  audit(db, 'hold', `Held “${p.title}”`, id);
  return listProposals(db).find((x) => x.id === id)!;
}

export function askExpert(db: Db, id: string) {
  const p = getProposal(db, id);
  db.update(t.proposals).set({ expert_requested: true }).where(eq(t.proposals.id, id)).run();
  audit(db, 'ask_expert', `Evidence requested from the product team for “${p.title}” · awaiting response (demo task)`, id);
  return listProposals(db).find((x) => x.id === id)!;
}

/** Revoke returns a proposal to pending. If it was published, a new release is created without it. */
export function revokeProposal(db: Db, id: string) {
  const p = getProposal(db, id);
  db.update(t.proposals).set({ status: 'pending' }).where(eq(t.proposals.id, id)).run();
  const rel = currentRelease(db);
  let release: number | null = null;
  if (rel.published_proposal_ids.includes(id)) {
    release = rel.version + 1;
    db.insert(t.releases)
      .values({ version: release, created_at: now(), published_proposal_ids: rel.published_proposal_ids.filter((x) => x !== id), note: `Revoked: ${p.title}` })
      .run();
    audit(db, 'revoke', `Revoked “${p.title}” · release v${release} published without it`, id);
  } else {
    audit(db, 'revoke', `Withdrew approval for “${p.title}”`, id);
  }
  return { proposal: listProposals(db).find((x) => x.id === id)!, release };
}

export function pendingChanges(db: Db) {
  return listProposals(db).filter((p) => p.staged && p.risk !== 'high');
}

/** Publish approved changes: creates a new versioned release. */
export function publish(db: Db, note?: string) {
  const changes = pendingChanges(db);
  if (!changes.length) throw new HttpError(409, 'No approved changes to publish. Review an answer in the brand portal first.');
  const rel = currentRelease(db);
  const version = rel.version + 1;
  const ids = [...rel.published_proposal_ids, ...changes.map((c) => c.id)];
  db.insert(t.releases).values({ version, created_at: now(), published_proposal_ids: ids, note: note ?? `Published ${changes.map((c) => c.title).join(', ')}` }).run();
  audit(db, 'publish', `Release v${version}: published ${changes.map((c) => `“${c.title}”`).join(', ')}`, null);
  return { version, published: changes.map((c) => c.id) };
}

export function insertProposals(db: Db, rows: Omit<ProposalRow, 'created_at' | 'expert_requested'>[]) {
  if (!rows.length) return;
  db.insert(t.proposals).values(rows.map((r) => ({ ...r, created_at: now(), expert_requested: false }))).run();
  audit(db, 'draft', `${rows.length} proposal(s) drafted from sources and added as pending`, null, rows[0].created_by === 'llm' ? 'llm_drafter' : 'brand_portal');
}

export function getShopperContext(db: Db): ShopperContext {
  return (db.select().from(t.demoState).where(eq(t.demoState.key, 'shopper_context')).get()?.value ?? {}) as ShopperContext;
}

export function setShopperContext(db: Db, ctx: ShopperContext) {
  db.insert(t.demoState).values({ key: 'shopper_context', value: ctx }).onConflictDoUpdate({ target: t.demoState.key, set: { value: ctx } }).run();
  return ctx;
}

/**
 * Shared answer preview: what shoppers and agents see now vs. if this proposal were published.
 * Computed by the engine for every pilot scenario that uses the proposal's requirement.
 */
export function previewProposal(db: Db, id: string) {
  const p = getProposal(db, id);
  const brand = getBrand(db);
  const products = getProducts(db);
  const ctx = getShopperContext(db);
  const published = currentRelease(db).published_proposal_ids.includes(id);
  const cur = snapshot(db);
  const withIt = snapshot(db, [id]);
  const without = snapshot(db, [], [id]);
  const scenarios = getScenarios(db).filter((s) => s.requirements.some((r) => r.key === p.requirement_key) && s.candidate_product_ids.includes(p.product_id));
  const rows = scenarios.map((s) => {
    const prods = s.candidate_product_ids.map((pid) => products.find((x) => x.id === pid)!);
    const framing = { brand, positive: s.eligibility === 'positive' };
    const run = (k: KnowledgeSnapshot) => {
      const evals = evaluate({ products: prods, requirements: s.requirements, mode: 'service', context: ctx, knowledge: k });
      const res = buildDecisionResponse(evals, { ...framing, knowledge: k, mode: 'service' });
      const sum = shopperSummary(evals, framing);
      return { status: evals[0].status as ProductStatus, headline: headline(evals, framing), shopper_answer: summaryText(sum), kind: sum.kind, next_step: res.next_step };
    };
    return { scenario_id: s.id, scenario_label: s.label, current: run(cur), proposed: run(published ? without : withIt) };
  });
  return {
    proposal_id: id,
    published,
    direction: published ? 'revoke' : 'publish',
    rows,
    note: rows.length
      ? null
      : p.risk === 'high'
        ? 'No pilot scenario uses this requirement. Publishing would put an unsupported claim on every channel. Keep on hold.'
        : 'No pilot scenario uses this requirement yet.',
  };
}

export interface Handoff {
  at: string;
  seller: string;
  product_id: string | null;
  size: string | null;
}

/** Demo purchase handoffs: recorded so the impact view only counts handoffs that actually happened. No order is placed. */
export function recordHandoff(db: Db, h: Omit<Handoff, 'at'>): Handoff[] {
  const list = listHandoffs(db);
  list.push({ ...h, at: now() });
  db.insert(t.demoState).values({ key: 'handoffs', value: list }).onConflictDoUpdate({ target: t.demoState.key, set: { value: list } }).run();
  return list;
}

export function listHandoffs(db: Db): Handoff[] {
  return (db.select().from(t.demoState).where(eq(t.demoState.key, 'handoffs')).get()?.value ?? []) as Handoff[];
}

/** Per-scenario request changes made in conversation (e.g. a new budget). Shared by the shopper and agent views. */
export function getJourneyRequirements(db: Db, scenarioId: string) {
  const all = (db.select().from(t.demoState).where(eq(t.demoState.key, 'journeys')).get()?.value ?? {}) as Record<string, { requirements: { key: string; value?: string | number; label: string }[] }>;
  const scenario = getScenario(db, scenarioId);
  if (!scenario) throw new HttpError(404, 'Unknown scenario');
  return { scenario, requirements: all[scenarioId]?.requirements ?? scenario.requirements, changed: Boolean(all[scenarioId]) };
}

export function setJourneyRequirements(db: Db, scenarioId: string, requirements: { key: string; value?: string | number; label: string }[]) {
  const all = (db.select().from(t.demoState).where(eq(t.demoState.key, 'journeys')).get()?.value ?? {}) as Record<string, unknown>;
  all[scenarioId] = { requirements };
  db.insert(t.demoState).values({ key: 'journeys', value: all }).onConflictDoUpdate({ target: t.demoState.key, set: { value: all } }).run();
}
