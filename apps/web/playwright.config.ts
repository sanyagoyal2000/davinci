import { defineConfig, devices } from '@playwright/test';

const PORT = 8799;
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, grepInvert: /@mobile/ },
    { name: 'mobile-360', use: { ...devices['Desktop Chrome'], viewport: { width: 360, height: 780 } }, grep: /@mobile/ },
  ],
  webServer: {
    // Mock LLM mode (no key) so the run is deterministic; fresh in-memory DB; serves the built web app.
    command: 'pnpm --filter @davinci/web build && pnpm --filter @davinci/server start',
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { PORT: String(PORT), DATABASE_PATH: ':memory:', LLM_PROVIDER: 'mock', LOG_LEVEL: 'warn', PUBLIC_BASE_URL: `http://localhost:${PORT}` },
  },
});
