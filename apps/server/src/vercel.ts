/**
 * Vercel serverless entry. The whole Fastify app (REST, SSE, MCP, poppy.json) runs inside one function.
 * State lives in an in-memory SQLite database per function instance: a cold start re-seeds the demo.
 * The app also listens on an ephemeral localhost port so internal MCP clients (agent view, host chat,
 * agent runs) talk to the SAME instance and therefore the same release.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';

const host = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
process.env.PUBLIC_BASE_URL ||= host ? `https://${host}` : 'http://localhost:8787';
process.env.DATABASE_PATH ||= ':memory:';
process.env.PAP_ALLOW_LOOPBACK_HTTP ||= 'false';
process.env.WEB_DIST ||= '/nonexistent';
process.env.LOG_LEVEL ||= 'warn';

let ready: ReturnType<typeof init> | null = null;
async function init() {
  const app = await buildApp(loadConfig());
  await app.listen({ port: 0, host: '127.0.0.1' });
  return app;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  ready ??= init();
  const app = await ready;
  app.server.emit('request', req, res);
}
