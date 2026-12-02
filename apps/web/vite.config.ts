import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const api = process.env.API_ORIGIN ?? 'http://localhost:8787';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': api, '/mcp': api, '/.well-known': api },
  },
  build: { outDir: 'dist', minify: process.env.NO_MINIFY ? false : 'esbuild', sourcemap: !!process.env.NO_MINIFY },
});
