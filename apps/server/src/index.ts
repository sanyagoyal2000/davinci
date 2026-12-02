import { buildApp } from './app.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const app = await buildApp(config);
await app.listen({ port: config.port, host: config.host });
app.log.info(
  {
    mcp: `${config.publicBaseUrl}/mcp`,
    discovery: `${config.publicBaseUrl}/.well-known/poppy.json`,
    llm: app.ctx.provider ? `${app.ctx.provider.id}:${app.ctx.provider.model}` : 'MOCK (no API key)',
  },
  'DaVinci decision service ready',
);
