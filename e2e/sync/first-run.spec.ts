import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { expect, test } from '@playwright/test';
import { shot } from './helpers.js';

// F18 story 8, the first run (AC-F18-8.1, 8.9, 8.12): a service that has never had a source says so and offers sample data; trying it
// labels everything; a source added in another tab ends it, and then the screens show the real thing, still syncing, never "no source".
// It runs against a development server of its own (the second extra server in playwright.config.ts: its port is the run's port plus 22),
// that nothing else adds a source to, and on one project only: the steps change the service for everyone who reads it.
test.use({ reducedMotion: 'reduce', baseURL: `http://127.0.0.1:${Number(process.env.PRDASH_E2E_PORT ?? 4318) + 22}` });
const token = process.env.PRDASH_TOKEN ?? 'e2e-launch-token';
const BANNER = 'Made-up pull requests. Nothing here is real or saved.';

let github: MockGithub;
test.beforeEach(async () => {
  github = await createMockGithub({ scenario: JSON.parse(JSON.stringify(loadScenario('default'))) });
});
test.afterEach(async () => {
  await github.close();
});

test('@AC-F18-8.1 @AC-F18-8.12 from nothing to a first sync: the offer, sample data, a source in another tab, then the real data', async ({ page, context }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('sync-desktop'), 'one run: the steps change the service for every reader');
  // (The development server lists fixture PRs in the queue, so the screen that is empty with no source is Team health.)
  await page.goto(`/?token=${token}#tab=health`);
  await expect(page.getByRole('heading', { level: 1, name: 'Team health' })).toBeVisible();
  await expect(page.getByText('No source yet')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try with sample data' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open Settings, Sources' })).toBeVisible();
  await shot(page, testInfo, 'first-run-offer');

  await page.getByRole('button', { name: 'Try with sample data' }).click();
  await expect(page.getByText(BANNER)).toBeVisible();
  await page.goto(`/?token=${token}#tab=queue&view=all`);
  await expect(page.getByText(BANNER)).toBeVisible();
  await expect(page.getByRole('listbox', { name: 'Pull requests' }).getByRole('option').first()).toBeVisible();
  await shot(page, testInfo, 'first-run-sample');

  // A source is added in another tab of the same browser.
  const other = await context.newPage();
  await other.goto(`/?token=${token}#tab=settings`);
  const panel = other.locator('.sync-panel');
  await panel.getByRole('button', { name: 'Add a source' }).click();
  await panel.getByRole('combobox', { name: 'Platform' }).selectOption({ label: 'GitHub' });
  await panel.getByRole('combobox', { name: 'Edition' }).selectOption('ghes');
  await panel.getByLabel('Host address').fill(await github.listen(0));
  await panel.getByRole('button', { name: 'Connect' }).click();
  await expect(panel.getByRole('listitem').filter({ hasText: '127.0.0.1' }).first()).toBeVisible();

  // The first tab drops the sample data by itself: no label, no offer, and never "no source" while a source exists.
  await expect(page.getByText(BANNER)).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Try with sample data' })).toHaveCount(0);
  await expect(page.getByText('No source yet')).toHaveCount(0);
  await expect(page).not.toHaveTitle(/^Sample data/);
  expect((await page.request.get('/sample/api/v1/queue')).status()).toBe(409);
  await shot(page, testInfo, 'first-run-after-source');
});
