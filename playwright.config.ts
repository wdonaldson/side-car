import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';
import type { Manifest } from './scripts/check-sections.js';
import { playwrightProjects, projectNameFor, selectedBrowsers, VIEWPORTS } from './scripts/lib/projects.js';
import { diskFs } from './scripts/lib/repo-fs.js';

// One Playwright project per section with an e2e folder, per browser, at phone (390), tablet (768) and desktop (1440),
// generated from sections.json (ADR-0018). Add a section's specs under e2e/<section>/; nothing to register here.
// Browsers: Chromium by default; PRDASH_E2E_BROWSERS=all runs Chromium, Firefox and WebKit (Playwright's own engines),
// or a list such as `firefox,webkit` (BROWSERS in scripts/lib/projects.ts is the one list; `msedge` is there too).
// Chromium keeps the plain project name (`shell-phone`); the others add the browser (`shell-phone-webkit`).
// Browsers are not installed by any script: run `npx playwright install chromium firefox webkit` once (CONTRIBUTING.md),
// or set PRDASH_E2E_CHANNEL=chrome to use an installed Google Chrome for the Chromium projects.
const root = fileURLToPath(new URL('.', import.meta.url));
const manifest = JSON.parse(readFileSync(`${root}sections.json`, 'utf8')) as Manifest;

const PORT = Number(process.env.PRDASH_E2E_PORT ?? 4318);
const TOKEN = process.env.PRDASH_TOKEN ?? 'e2e-launch-token';
// Two more development servers, each with a database of its own that no other spec touches (F18 story 8): the sample-data specs walk
// `/sample`, which ends the moment any source exists, and the first-run spec starts from no source at all and adds one. The main server
// is shared by every other spec, which add and remove sources as they please. Sample-data specs use `SAMPLE_PORT` as their base
// address (see the project's `baseURL` below); the first-run spec points itself at `FIRST_RUN_PORT`.
export const SAMPLE_PORT = PORT + 12;
export const FIRST_RUN_PORT = PORT + 22;
const channel = process.env.PRDASH_E2E_CHANNEL;
const browsers = selectedBrowsers(process.env.PRDASH_E2E_BROWSERS);
const registry = devices as Record<string, (typeof devices)[string]>;

export default defineConfig({
  testMatch: '**/*.spec.ts',
  fullyParallel: true,
  forbidOnly: process.env.CI !== undefined,
  retries: process.env.CI === undefined ? 0 : 1,
  reporter: process.env.CI === undefined ? 'list' : [['list'], ['html', { open: 'never' }]],
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: 'retain-on-failure' },
  projects: browsers.flatMap((browser) =>
    playwrightProjects(manifest, diskFs(root)).map((p) => {
      const viewport = VIEWPORTS[p.viewport];
      const profile = registry[p.viewport === 'phone' && browser.phoneDevice !== undefined ? browser.phoneDevice : browser.device] ?? {};
      const useChannel = browser.channel ?? (browser.engine === 'chromium' ? channel : undefined);
      return {
        name: projectNameFor(p.name, browser.id),
        testDir: p.testDir,
        use: {
          ...profile,
          ...(p.name === 'sample' ? { baseURL: `http://127.0.0.1:${SAMPLE_PORT}` } : {}),
          ...(useChannel === undefined ? {} : { channel: useChannel }),
          viewport: { width: viewport.width, height: viewport.height },
          hasTouch: viewport.hasTouch,
        },
      };
    }),
  ),
  // The built web shell served by the local service, on a fixed launch token, without opening a browser.
  webServer: [
    {
      command: 'npm run build:harness && npx tsx server/src/bin/dev.ts',
      url: `http://127.0.0.1:${PORT}/?token=${TOKEN}`,
      env: { PRDASH_NO_OPEN: '1', PRDASH_TOKEN: TOKEN, PRDASH_PORT: String(PORT) },
      reuseExistingServer: process.env.CI === undefined,
      timeout: 60_000,
    },
    ...[SAMPLE_PORT, FIRST_RUN_PORT].map((port) => ({
      command: 'npx tsx server/src/bin/dev.ts',
      url: `http://127.0.0.1:${port}/?token=${TOKEN}`,
      env: { PRDASH_NO_OPEN: '1', PRDASH_TOKEN: TOKEN, PRDASH_PORT: String(port) },
      reuseExistingServer: process.env.CI === undefined,
      timeout: 60_000,
    })),
  ],
});
