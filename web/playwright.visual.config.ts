import { defineConfig, devices } from '@playwright/test';

// Visual snapshots of the stories tagged `snapshot`: each at phone (390), tablet (768) and desktop (1440), in light and
// dark. Run `npm run test:visual` (builds Storybook, serves it, compares) and `npm run test:visual -- --update-snapshots`
// to accept a change. Not part of `npm run ci`: pixels differ by operating system and font, so baselines are kept per
// platform and browser under visual/__screenshots__/<platform>/<browser>/ and only the ones listed there are checked.
// Browsers: Chromium by default; PRDASH_E2E_BROWSERS=all runs Chromium, Firefox and WebKit, like the e2e suite.
// PRDASH_E2E_CHANNEL=chrome uses an installed Google Chrome for Chromium.
const PORT = Number(process.env.PRDASH_VISUAL_PORT ?? 6007);
const channel = process.env.PRDASH_E2E_CHANNEL;
const asked = (process.env.PRDASH_E2E_BROWSERS ?? '').trim();
const ids = asked === '' ? ['chromium'] : asked === 'all' ? ['chromium', 'firefox', 'webkit'] : asked.split(',').map((x) => x.trim());
const DEVICES: Record<string, string> = { chromium: 'Desktop Chrome', firefox: 'Desktop Firefox', webkit: 'Desktop Safari' };
const registry = devices as Record<string, (typeof devices)[string]>;

export default defineConfig({
  testDir: 'visual',
  testMatch: '**/*.visual.ts',
  snapshotPathTemplate: '{testDir}/__screenshots__/{platform}/{projectName}/{arg}{ext}',
  fullyParallel: true,
  forbidOnly: process.env.CI !== undefined,
  reporter: 'list',
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.002, animations: 'disabled' } },
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    reducedMotion: 'reduce',
  },
  projects: ids.map((id) => ({
    name: id,
    use: { ...(registry[DEVICES[id] ?? ''] ?? {}), ...(id === 'chromium' && channel !== undefined ? { channel } : {}) },
  })),
  webServer: {
    command: `npx vite preview --outDir dist/storybook --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}/index.json`,
    reuseExistingServer: process.env.CI === undefined,
    timeout: 30_000,
  },
});
