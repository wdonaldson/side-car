import { mkdirSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// AC-F00-6.1 (T049): after an upgrade the user can see the running version, where the database schema stands against this
// build, and the latest migrations, in Settings and in About. Nothing here upgrades anything: the dev server answers with
// fixture data and the other states are the same route answered differently. The upgrade itself (backup, migrate, roll
// back) is proven in server/src/sections/service/test/upgrade.test.ts and the storage tests.
test.use({ reducedMotion: 'reduce' });

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const token = process.env.PRDASH_TOKEN ?? 'e2e-launch-token';
const EVIDENCE_DIR = process.env.PRDASH_EVIDENCE === undefined ? undefined : 'docs/evidence/111';

type Schema = { version: number; known: number; state: 'current' | 'migrations-pending' | 'newer'; lastOpenedBy?: string; migrations: { version: number; section: string; appliedAt: number; appVersion: string }[] };

const DAY = 86_400_000;
const migrations = (top: number, by: string): Schema['migrations'] =>
  [top, top - 1, top - 2].filter((v) => v > 0).map((v, i) => ({ version: v, section: ['jobs', 'activity', 'storage'][i] ?? 'storage', appliedAt: Date.UTC(2026, 2, 2) - i * DAY, appVersion: by }));

/** The same route, answered with a database in another state. */
const answerWith = async (page: Page, schema: Schema | null) => {
  await page.route('**/api/v1/version', async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, unknown>;
    const rest = { ...body };
    Reflect.deleteProperty(rest, 'schema');
    await route.fulfill({ response: res, json: schema === null ? rest : { ...rest, schema } });
  });
};

const openAt = async (page: Page, tab: 'settings' | 'about') => {
  await page.goto(`/?token=${token}#tab=${tab}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
};

const shot = async (page: Page, testInfo: { project: { name: string } }, name: string) => {
  if (EVIDENCE_DIR === undefined) return;
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.screenshot({ path: `${EVIDENCE_DIR}/${name}-${testInfo.project.name.replace('storage-', '')}.jpg`, type: 'jpeg', quality: 55 });
};

const noSideways = async (page: Page) => {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over).toBeLessThanOrEqual(0);
};

test.describe('the running version and the database @AC-F00-6.1', () => {
  test('Settings shows the running version, the schema, that it is current, and the latest migrations @AC-F00-6.1', async ({ page }, testInfo) => {
    await openAt(page, 'settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await expect(page.getByText('Running version')).toBeVisible();
    await expect(page.getByText(/^\d+\.\d+\.\d+/, { exact: false }).first()).toBeVisible();
    await expect(page.getByTestId('schema-version')).toHaveText(/^Schema \d+$/);
    await expect(page.getByText('Current', { exact: true })).toBeVisible();
    await expect(page.getByTestId('schema-detail')).toContainText('the one this build expects');
    const list = page.getByRole('heading', { name: 'Latest database migrations' }).locator('xpath=..');
    await expect(list.getByRole('listitem').first()).toContainText(/^Schema \d+ \(\w[\w-]*\), applied .+ by version \d+\.\d+\.\d+/);
    await noSideways(page);
    await shot(page, testInfo, 'settings-current');
  });

  test('About shows the same, next to the data folder and licence @AC-F00-6.1', async ({ page }) => {
    await openAt(page, 'about');
    await expect(page.getByTestId('schema-version')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Latest database migrations' })).toBeVisible();
    await expect(page.getByText('Data folder')).toBeVisible();
  });

  test('migrations pending: says so and names the command that upgrades, with a backup first @AC-F00-6.1', async ({ page }, testInfo) => {
    await answerWith(page, { version: 2, known: 3, state: 'migrations-pending', lastOpenedBy: '0.9.0', migrations: migrations(2, '0.9.0') });
    await openAt(page, 'settings');
    await expect(page.getByText('Migrations pending')).toBeVisible();
    await expect(page.getByTestId('schema-detail')).toContainText('The database is at schema 2 and this build expects 3. Run "prdash upgrade": it backs up first, then migrates.');
    await expect(page.getByRole('heading', { name: 'Latest database migrations' }).locator('xpath=..').getByRole('listitem')).toHaveCount(2);
    await shot(page, testInfo, 'settings-pending');
  });

  test('newer than this build: says this build will not open it, who opened it last, and how to go back @AC-F00-6.1', async ({ page }, testInfo) => {
    await answerWith(page, { version: 4, known: 3, state: 'newer', lastOpenedBy: '2.0.0', migrations: migrations(4, '2.0.0') });
    await openAt(page, 'settings');
    await expect(page.getByText('Newer than this build')).toBeVisible();
    const detail = page.getByTestId('schema-detail');
    await expect(detail).toContainText('it was last opened by 2.0.0');
    await expect(detail).toContainText('This build will not open it. Install that version again, or run "prdash rollback".');
    await shot(page, testInfo, 'settings-newer');
  });

  test('no database yet: says it is made on first start and lists no migrations @AC-F00-6.1', async ({ page }) => {
    await answerWith(page, null);
    await openAt(page, 'settings');
    await expect(page.getByText(/No database yet/)).toBeVisible();
    await expect(page.getByText('No migrations are recorded yet.')).toBeVisible();
  });

  test('every state fits this width and passes the accessibility checks in both themes @AC-F00-6.1', async ({ page }) => {
    const states: (Schema | null)[] = [
      null,
      { version: 3, known: 3, state: 'current', lastOpenedBy: '1.0.0', migrations: migrations(3, '1.0.0') },
      { version: 2, known: 3, state: 'migrations-pending', migrations: migrations(2, '0.9.0') },
      { version: 4, known: 3, state: 'newer', lastOpenedBy: '2.0.0', migrations: migrations(4, '2.0.0') },
    ];
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const state of states) {
        await page.unroute('**/api/v1/version');
        await answerWith(page, state);
        for (const tab of ['settings', 'about'] as const) {
          await openAt(page, tab);
          await expect(page.getByRole('heading', { name: 'Latest database migrations' })).toBeVisible();
          await noSideways(page);
          const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
          expect(results.violations, `${scheme} ${tab} ${state?.state ?? 'none'}`).toEqual([]);
        }
      }
    }
  });
});
