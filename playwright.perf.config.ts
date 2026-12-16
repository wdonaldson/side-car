import { defineConfig, devices } from '@playwright/test';

// The slow budget checks (`npm run perf`, never `npm run ci`): one desktop Chrome, one worker, no retries, so a timing
// is not shared with another test. Same browser rules as playwright.config.ts: no download, PRDASH_E2E_CHANNEL=chrome
// uses an installed Google Chrome. Budgets live in docs/architecture/budgets.json.
const PORT = Number(process.env.PRDASH_PERF_PORT ?? 4319);
const TOKEN = process.env.PRDASH_TOKEN ?? 'perf-launch-token';
const channel = process.env.PRDASH_E2E_CHANNEL;

export default defineConfig({
  testDir: 'e2e/perf',
  testMatch: '**/*.perf.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    ...(channel === undefined ? {} : { channel }),
    viewport: { width: 1440, height: 900 },
    baseURL: `http://127.0.0.1:${PORT}`,
  },
  // The built harness, served by the local service on a fixed token. `npm run perf` builds it first.
  webServer: {
    command: 'npx tsx server/src/bin/dev.ts',
    url: `http://127.0.0.1:${PORT}/?token=${TOKEN}`,
    env: { PRDASH_NO_OPEN: '1', PRDASH_TOKEN: TOKEN, PRDASH_PORT: String(PORT) },
    reuseExistingServer: process.env.CI === undefined,
    timeout: 60_000,
  },
});
