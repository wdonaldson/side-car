import { fileURLToPath } from 'node:url';
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

// Every story is a test, in both themes and with the sample brand pack: it renders in a real browser, its `play` function (the interaction test)
// runs, and the accessibility addon fails it on a WCAG violation. Run with `npm run test:stories`. It is not in the
// root Vitest projects because it needs a Playwright browser, like `npm run e2e` (PRDASH_E2E_CHANNEL=chrome uses
// an installed Google Chrome).
const channel = process.env.PRDASH_E2E_CHANNEL;
const configDir = fileURLToPath(new URL('.storybook', import.meta.url));

export default defineConfig({
  test: {
    // Light and dark with the built-in look, and light and dark again with the sample client brand pack.
    projects: (
      [
        ['light', 'default'],
        ['dark', 'default'],
        ['light', 'contoso'],
        ['dark', 'contoso'],
      ] as const
    ).map(([theme, brand]) => ({
      plugins: [storybookTest({ configDir, initialGlobals: { theme, brand } })],
      test: {
        name: brand === 'default' ? `stories-${theme}` : `stories-${brand}-${theme}`,
        browser: {
          enabled: true,
          headless: true,
          provider: playwright({ ...(channel === undefined ? {} : { launchOptions: { channel } }) }),
          instances: [{ browser: 'chromium' as const }],
        },
      },
    })),
  },
});
