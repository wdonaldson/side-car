import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';
import type { Manifest } from './scripts/check-sections.js';
import { playwrightProjects, VIEWPORTS } from './scripts/lib/projects.js';
import { diskFs } from './scripts/lib/repo-fs.js';

// One Playwright project per section with an e2e folder, at phone (390), tablet (768) and desktop (1440),
// generated from sections.json (ADR-0018). Add a section's specs under e2e/<section>/; nothing to register here.
// Browsers are not installed by any script: run `npx playwright install chromium` once (CONTRIBUTING.md), or set
// PRDASH_E2E_CHANNEL=chrome to use an installed Google Chrome.
const root = fileURLToPath(new URL('.', import.meta.url));
const manifest = JSON.parse(readFileSync(`${root}sections.json`, 'utf8')) as Manifest;

const PORT = Number(process.env.PRDASH_E2E_PORT ?? 4318);
const TOKEN = process.env.PRDASH_TOKEN ?? 'e2e-launch-token';
const channel = process.env.PRDASH_E2E_CHANNEL;

export default defineConfig({
  testMatch: '**/*.spec.ts',
  fullyParallel: true,
  forbidOnly: process.env.CI !== undefined,
  retries: process.env.CI === undefined ? 0 : 1,
  reporter: process.env.CI === undefined ? 'list' : [['list'], ['html', { open: 'never' }]],
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: 'retain-on-failure' },
  projects: playwrightProjects(manifest, diskFs(root)).map((p) => ({
    name: p.name,
    testDir: p.testDir,
    use: {
      ...devices['Desktop Chrome'],
      ...(channel === undefined ? {} : { channel }),
      viewport: { width: VIEWPORTS[p.viewport].width, height: VIEWPORTS[p.viewport].height },
      hasTouch: VIEWPORTS[p.viewport].hasTouch,
    },
  })),
  // The built web shell served by the local service, on a fixed launch token, without opening a browser.
  webServer: {
    command: 'npm run build:harness && npx tsx server/src/bin/dev.ts',
    url: `http://127.0.0.1:${PORT}/?token=${TOKEN}`,
    env: { PRDASH_NO_OPEN: '1', PRDASH_TOKEN: TOKEN, PRDASH_PORT: String(PORT) },
    reuseExistingServer: process.env.CI === undefined,
    timeout: 60_000,
  },
});
