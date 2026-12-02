import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import * as schema from './schema.js';
import { SEED_VERSION, seed } from './seed.js';

export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Database(path);
  sqlite.pragma('journal_mode = WAL');
  sqlite.exec(schema.DDL);
  const db = drizzle(sqlite, { schema }) as Db;
  // Demo database: if the seed format changed (or the DB is empty), restore the seed.
  const cols = sqlite.prepare('PRAGMA table_info(mcp_logs)').all() as { name: string }[];
  if (!cols.some((c) => c.name === 'top_status')) sqlite.exec('ALTER TABLE mcp_logs ADD COLUMN top_status TEXT');
  const ver = sqlite.prepare("SELECT value FROM demo_state WHERE key = 'seed_version'").get() as { value: string } | undefined;
  if (!ver || JSON.parse(ver.value) !== SEED_VERSION) seed(db);
  return db;
}
