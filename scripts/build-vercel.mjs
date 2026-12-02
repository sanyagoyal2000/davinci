// Bundles the server into build/server.mjs for the Vercel function (api/index.mjs).
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const req = createRequire(new URL('../apps/server/package.json', import.meta.url));
const serverEntry = req.resolve('@modelcontextprotocol/ext-apps/server');
const extApps = readFileSync(new URL('../app-with-deps.js', 'file://' + serverEntry.replace(/[^/]+$/, '')), 'utf8');

await build({
  entryPoints: ['apps/server/src/vercel.ts'],
  outfile: 'build/server.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  external: ['better-sqlite3'],
  define: { __EXT_APPS_BUNDLE__: JSON.stringify(extApps) },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'info',
});
