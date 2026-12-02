import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = resolve(fileURLToPath(import.meta.url), '..');

export interface Config {
  port: number;
  host: string;
  /** Public origin used in poppy.json and links, e.g. https://abc.trycloudflare.com */
  publicBaseUrl: string;
  databasePath: string;
  corsOrigins: string[];
  llm: {
    LLM_PROVIDER?: string;
    LLM_MODEL?: string;
    ANTHROPIC_API_KEY?: string;
    OPENAI_API_KEY?: string;
    OPENAI_BASE_URL?: string;
  };
  /** Allow the PAP test client to reach a loopback http:// origin (local dev only). */
  papAllowLoopbackHttp: boolean;
  webDist: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT ?? 8787);
  const publicBaseUrl = (env.PUBLIC_BASE_URL ?? `http://localhost:${port}`).replace(/\/$/, '');
  return {
    port,
    host: env.HOST ?? '0.0.0.0',
    publicBaseUrl,
    databasePath: env.DATABASE_PATH ?? resolve(here, '../data/davinci.db'),
    corsOrigins: (env.CORS_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173').split(',').map((s) => s.trim()).filter(Boolean),
    llm: {
      LLM_PROVIDER: env.LLM_PROVIDER,
      LLM_MODEL: env.LLM_MODEL,
      ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY,
      OPENAI_API_KEY: env.OPENAI_API_KEY,
      OPENAI_BASE_URL: env.OPENAI_BASE_URL,
    },
    papAllowLoopbackHttp: (env.PAP_ALLOW_LOOPBACK_HTTP ?? 'true') === 'true',
    webDist: env.WEB_DIST ?? resolve(here, '../../web/dist'),
  };
}
