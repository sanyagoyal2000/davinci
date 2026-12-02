import {
  SEED_BRAND,
  SEED_CATEGORY,
  SEED_PRODUCTS,
  SEED_PROPOSALS,
  SEED_RELEASE_V1,
  SEED_SCENARIOS,
  SEED_SOURCES,
} from '@davinci/engine';
import type { Db } from './client.js';
import * as t from './schema.js';

export const SEED_TIME = '2026-12-01T09:00:00.000Z';
/** Bump when the seed shape changes; older demo databases are reseeded on start. */
export const SEED_VERSION = 3;

/** Fictional request history for unanswered questions, shown labelled as sample history. */
export const SAMPLE_REQUESTS: Record<string, number> = { 'Hood fits over a climbing helmet': 14, 'Alpine winter climbing': 6 };

/** Wipe every table and restore the fictional Ridgeline seed (release v1). */
export function seed(db: Db): void {
  db.$client.transaction(() => {
    for (const table of t.ALL_TABLES) db.$client.exec(`DELETE FROM ${table}`);
    db.$client.exec("DELETE FROM sqlite_sequence WHERE name IN ('audit_log','mcp_logs')");
    db.insert(t.brands).values(SEED_BRAND).run();
    db.insert(t.categories).values(SEED_CATEGORY).run();
    db.insert(t.products).values(SEED_PRODUCTS.map((p) => ({ ...p, open_questions: p.open_questions ?? [] }))).run();
    db.insert(t.sources).values(SEED_SOURCES).run();
    db.insert(t.proposals)
      .values(SEED_PROPOSALS.map((p) => ({
        ...p,
        risk_reason: p.risk === 'high' ? 'Supported only by a single review; no test evidence. High-risk claims cannot be approved.' : null,
        expert_requested: false,
        created_at: SEED_TIME,
      })))
      .run();
    db.insert(t.releases).values({ version: 1, created_at: SEED_TIME, published_proposal_ids: SEED_RELEASE_V1, note: 'Initial release · use guidance and light-rain limitation' }).run();
    db.insert(t.scenarios)
      .values(SEED_SCENARIOS.map(({ shopper: _s, ...s }) => s))
      .run();
    db.insert(t.shopperProfiles)
      .values(SEED_SCENARIOS.map((s) => ({ scenario_id: s.id, chest_cm: s.shopper.chest_cm, preferred_fit: s.shopper.preferred_fit, persona: s.shopper.persona })))
      .run();
    db.insert(t.auditLog).values({ at: SEED_TIME, actor: 'seed', action: 'publish', target: null, release_version: 1, message: 'Seeded release v1 (3 published items)' }).run();
    db.insert(t.demoState).values([{ key: 'shopper_context', value: {} }, { key: 'handoffs', value: [] }, { key: 'journeys', value: {} }, { key: 'seed_version', value: SEED_VERSION }]).run();
  })();
}
