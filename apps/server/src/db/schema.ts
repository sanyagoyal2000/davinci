import { sqliteTable, text, integer, real } from 'drizzle-orm/sqlite-core';

const json = <T>(name: string) => text(name, { mode: 'json' }).$type<T>();

export const brands = sqliteTable('brands', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  short_name: text('short_name').notNull(),
  domain: text('domain').notNull(),
  retailers: json<{ name: string; domain: string }[]>('retailers').notNull(),
});

export const categories = sqliteTable('categories', {
  id: text('id').primaryKey(),
  brand_id: text('brand_id').notNull(),
  label: text('label').notNull(),
});

export const products = sqliteTable('products', {
  id: text('id').primaryKey(),
  brand_id: text('brand_id').notNull(),
  category_id: text('category_id').notNull(),
  name: text('name').notNull(),
  price_gbp: real('price_gbp').notNull(),
  attributes_basic: json<Record<string, unknown>>('attributes_basic').notNull(),
  garment_measurements: json<{ chest_cm?: Record<string, number> } | null>('garment_measurements'),
  open_questions: json<{ question: string; relevant_to: string[] }[]>('open_questions').notNull(),
});

export const sources = sqliteTable('sources', {
  id: text('id').primaryKey(),
  product_id: text('product_id').notNull(),
  type: text('type').$type<'spec' | 'support_record' | 'review_summary' | 'product_team_brief'>().notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  count: integer('count').notNull(),
  redacted: integer('redacted', { mode: 'boolean' }).notNull(),
});

export const proposals = sqliteTable('proposals', {
  id: text('id').primaryKey(),
  product_id: text('product_id').notNull(),
  kind: text('kind').$type<'guidance' | 'limitation' | 'claim'>().notNull(),
  requirement_key: text('requirement_key').notNull(),
  title: text('title').notNull(),
  statement: text('statement').notNull(),
  rule: json<Record<string, unknown> | null>('rule'),
  evidence: json<{ source_id: string; quote: string }[]>('evidence').notNull(),
  status: text('status').$type<'pending' | 'approved' | 'held'>().notNull(),
  created_by: text('created_by').$type<'llm' | 'human'>().notNull(),
  risk: text('risk').$type<'normal' | 'high'>().notNull(),
  risk_reason: text('risk_reason'),
  expert_requested: integer('expert_requested', { mode: 'boolean' }).notNull().default(false),
  created_at: text('created_at').notNull(),
});

export const releases = sqliteTable('releases', {
  version: integer('version').primaryKey(),
  created_at: text('created_at').notNull(),
  published_proposal_ids: json<string[]>('published_proposal_ids').notNull(),
  note: text('note').notNull(),
});

export const auditLog = sqliteTable('audit_log', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  at: text('at').notNull(),
  actor: text('actor').notNull(),
  action: text('action').notNull(),
  target: text('target'),
  release_version: integer('release_version'),
  message: text('message').notNull(),
});

export const scenarios = sqliteTable('scenarios', {
  id: text('id').primaryKey(),
  label: text('label').notNull(),
  need_text: text('need_text').notNull(),
  requirements: json<{ key: string; value?: string | number; label: string }[]>('requirements').notNull(),
  candidate_product_ids: json<string[]>('candidate_product_ids').notNull(),
  eligibility: text('eligibility').$type<'positive' | 'negative'>().notNull(),
  expected: json<Record<string, unknown>>('expected').notNull(),
});

export const shopperProfiles = sqliteTable('shopper_profiles', {
  scenario_id: text('scenario_id').primaryKey(),
  chest_cm: real('chest_cm').notNull(),
  preferred_fit: text('preferred_fit').$type<'regular' | 'roomy'>().notNull(),
  persona: text('persona').notNull(),
});

export const agentRuns = sqliteTable('agent_runs', {
  id: text('id').primaryKey(),
  mode: text('mode').notNull(),
  scenario_id: text('scenario_id').notNull(),
  model: text('model').notNull(),
  release_version: integer('release_version').notNull(),
  benchmark_id: text('benchmark_id'),
  started_at: text('started_at').notNull(),
  trace: json<unknown[]>('trace').notNull(),
  outcome: json<unknown>('outcome'),
  grades: json<unknown>('grades'),
});

export const benchmarkRuns = sqliteTable('benchmark_runs', {
  id: text('id').primaryKey(),
  created_at: text('created_at').notNull(),
  release_version: integer('release_version').notNull(),
  status: text('status').$type<'running' | 'complete' | 'failed'>().notNull(),
  config: json<Record<string, unknown>>('config').notNull(),
  results: json<unknown>('results'),
});

export const mcpLogs = sqliteTable('mcp_logs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  at: text('at').notNull(),
  channel: text('channel').notNull(),
  method: text('method').notNull(),
  tool: text('tool'),
  args: json<unknown>('args'),
  valid: integer('valid', { mode: 'boolean' }).notNull(),
  error: text('error'),
  latency_ms: integer('latency_ms').notNull(),
  release_version: integer('release_version').notNull(),
  unknown_product_facts: json<string[]>('unknown_product_facts'),
  top_status: text('top_status'),
});

/** Shared demo state (e.g. the shopper context both shopper views use). Replaces localStorage. */
export const demoState = sqliteTable('demo_state', {
  key: text('key').primaryKey(),
  value: json<unknown>('value').notNull(),
});

export const DDL = `
CREATE TABLE IF NOT EXISTS brands (id TEXT PRIMARY KEY, name TEXT NOT NULL, short_name TEXT NOT NULL, domain TEXT NOT NULL, retailers TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY, brand_id TEXT NOT NULL, label TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY, brand_id TEXT NOT NULL, category_id TEXT NOT NULL, name TEXT NOT NULL, price_gbp REAL NOT NULL, attributes_basic TEXT NOT NULL, garment_measurements TEXT, open_questions TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sources (id TEXT PRIMARY KEY, product_id TEXT NOT NULL, type TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, count INTEGER NOT NULL, redacted INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS proposals (id TEXT PRIMARY KEY, product_id TEXT NOT NULL, kind TEXT NOT NULL, requirement_key TEXT NOT NULL, title TEXT NOT NULL, statement TEXT NOT NULL, rule TEXT, evidence TEXT NOT NULL, status TEXT NOT NULL, created_by TEXT NOT NULL, risk TEXT NOT NULL, risk_reason TEXT, expert_requested INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS releases (version INTEGER PRIMARY KEY, created_at TEXT NOT NULL, published_proposal_ids TEXT NOT NULL, note TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT, release_version INTEGER, message TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS scenarios (id TEXT PRIMARY KEY, label TEXT NOT NULL, need_text TEXT NOT NULL, requirements TEXT NOT NULL, candidate_product_ids TEXT NOT NULL, eligibility TEXT NOT NULL, expected TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS shopper_profiles (scenario_id TEXT PRIMARY KEY, chest_cm REAL NOT NULL, preferred_fit TEXT NOT NULL, persona TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS agent_runs (id TEXT PRIMARY KEY, mode TEXT NOT NULL, scenario_id TEXT NOT NULL, model TEXT NOT NULL, release_version INTEGER NOT NULL, benchmark_id TEXT, started_at TEXT NOT NULL, trace TEXT NOT NULL, outcome TEXT, grades TEXT);
CREATE TABLE IF NOT EXISTS benchmark_runs (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, release_version INTEGER NOT NULL, status TEXT NOT NULL, config TEXT NOT NULL, results TEXT);
CREATE TABLE IF NOT EXISTS mcp_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, channel TEXT NOT NULL, method TEXT NOT NULL, tool TEXT, args TEXT, valid INTEGER NOT NULL, error TEXT, latency_ms INTEGER NOT NULL, release_version INTEGER NOT NULL, unknown_product_facts TEXT, top_status TEXT);
CREATE TABLE IF NOT EXISTS demo_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

export const ALL_TABLES = [
  'brands', 'categories', 'products', 'sources', 'proposals', 'releases', 'audit_log', 'scenarios',
  'shopper_profiles', 'agent_runs', 'benchmark_runs', 'mcp_logs', 'demo_state',
];
