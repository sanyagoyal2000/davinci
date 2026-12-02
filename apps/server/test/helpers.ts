import type { LlmProvider } from '@davinci/llm';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db/client.js';

export async function startTestApp(provider: LlmProvider | null = null) {
  const config = loadConfig({ ...process.env, DATABASE_PATH: ':memory:', PORT: '0', CORS_ORIGINS: 'http://localhost:5173', PAP_ALLOW_LOOPBACK_HTTP: 'true', WEB_DIST: '/nonexistent' });
  const db = openDb(':memory:');
  const app = await buildApp(config, { db, provider, logger: false });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address() as { port: number };
  const base = `http://127.0.0.1:${addr.port}`;
  config.publicBaseUrl = base;
  const api = async <T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> => {
    const res = await fetch(base + path, { method, headers: body !== undefined ? { 'content-type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  const sse = async (path: string, body: unknown) => {
    const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const text = await res.text();
    return text
      .split('\n\n')
      .filter(Boolean)
      .map((chunk) => {
        const event = chunk.match(/^event: (.*)$/m)?.[1];
        const data = chunk.match(/^data: (.*)$/m)?.[1];
        return { event, data: data ? JSON.parse(data) : null };
      });
  };
  return { app, db, config, base, api, sse, close: () => app.close() };
}
