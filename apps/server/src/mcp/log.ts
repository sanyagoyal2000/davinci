import { desc } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import * as t from '../db/schema.js';
import { currentRelease } from '../services/knowledge.js';

export interface McpLogEntry {
  channel: string;
  method: string;
  tool: string | null;
  args: unknown;
  valid: boolean;
  error: string | null;
  latency_ms: number;
  unknown_product_facts: string[] | null;
  top_status?: string | null;
}

export function logMcpCall(db: Db, e: McpLogEntry) {
  db.insert(t.mcpLogs).values({ ...e, at: new Date().toISOString(), release_version: currentRelease(db).version }).run();
}

export function listMcpLogs(db: Db, limit = 100) {
  return db.select().from(t.mcpLogs).orderBy(desc(t.mcpLogs.id)).limit(limit).all();
}
