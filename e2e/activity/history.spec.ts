import { shot as takeShot } from '../support/shots.js';
import { expectAccessible } from '../support/a11y.js';
import { expect, test, type Page } from '@playwright/test';
import { modeOf, noSidewaysScroll, token } from '../shell/helpers.js';

// History (F02 US7, epic #3): closed PRs the user took part in, from `GET /api/v1/history` over the dev fixture (fictional
// Contoso data). The F02 spec is not pulled yet, so the AC ids are in the titles, not as @AC tags (check:ac would refuse
// a tag with no spec behind it). Evidence screenshots are taken with PRDASH_EVIDENCE=1.
test.use({ reducedMotion: 'reduce' });

// The dev fixture holds history but no connected source, so the data state would say "no source": these tests are about History, so the
// data state says a source is synced and delivering (a test about the data state routes its own, which wins over this one).
test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/data-state', (route) =>
    route.fulfill({ json: { phase: 'ready', sources: [{ sourceId: 'gh:fixture', displayName: 'Contoso', state: 'synced', credential: 'ok' }], openPrs: 10 } }),
  );
});

const SHOWN = 10; // the fixture: ten closed PRs with an interaction inside retention

const open = async (page: Page, hash = '#tab=history') => {
  await page.goto(`/?token=${token}${hash}`);
  await expect(page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible();
};
const list = (page: Page) => page.getByRole('listbox', { name: 'Closed pull requests' });
const cards = (page: Page) => list(page).getByRole('option');
const here = (page: Page) => page.evaluate(() => window.location.hash);
const filter = (page: Page, name: string) => page.getByRole('combobox', { name, exact: true });
const titles = async (page: Page) => (await cards(page).locator('.app-hcard__title').allTextContents()).map((t) => t.trim());

// Back to the list: the Back button on a phone, Esc on a tablet's drawer; beside the list on a desktop there is nothing to close.
const closeDetail = async (page: Page) => {
  const mode = modeOf(page);
  if (mode === 'narrow') await page.getByRole('button', { name: 'Back to History' }).click();
  else if (mode === 'medium') await page.keyboard.press('Escape');
  await expect(list(page)).toBeVisible();
  await expect.poll(() => here(page)).not.toContain('sel=');
};

// A drawer slides in and out; the check waits for it to settle.
const fits = (page: Page) => expect(() => noSidewaysScroll(page)).toPass({ timeout: 3000 });

const shot = (page: Page, testInfo: { project: { name: string }; title: string }, name: string) => takeShot(page, testInfo, '', name);

test.describe('History: the list, filters and search', () => {
  test('closed PRs I took part in, newest first, on both platforms, with what I did @AC-F02-7.2', async ({ page }, testInfo) => {
    await open(page);
    await expect(cards(page)).toHaveCount(SHOWN);
    await expect(page.getByRole('status').filter({ hasText: 'closed PRs' })).toHaveText(`${SHOWN} closed PRs`);
    expect((await titles(page))[0]).toBe('Add saved filters to the queue view');
    // Never a PR I did nothing on, and none past retention.
    await expect(page.getByText('A PR the user never opened in the app')).toHaveCount(0);
    await expect(page.getByText('Add a health check route')).toHaveCount(0);
    const first = cards(page).first();
    await expect(first).toContainText('contoso/web-app #96');
    await expect(first).toContainText('Merged');
    await expect(first).toContainText('GitHub');
    await expect(first).toContainText('You: Commented 2 times, Approved, Ran an AI review, Viewed 4 files');
    await expect(cards(page).filter({ hasText: 'Azure DevOps' }).first()).toBeVisible();
    await expect(cards(page).filter({ hasText: 'Abandoned' })).toHaveCount(2);
    await shot(page, testInfo, 'history-list');
  });

  test('filters by outcome, source, repo and date; they combine and clear @AC-F02-7.2', async ({ page }) => {
    await open(page);
    await filter(page, 'Outcome').selectOption('merged');
    await expect(cards(page)).toHaveCount(6);
    await filter(page, 'Source').selectOption('ado');
    await expect(cards(page)).toHaveCount(2);
    await expect(page.getByRole('status').filter({ hasText: 'closed PRs' })).toHaveText('2 of 10 closed PRs');
    expect(await here(page)).toBe('#tab=history&outcome=merged&source=ado');
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(cards(page)).toHaveCount(SHOWN);
    expect(await here(page)).toBe('#tab=history');

    await filter(page, 'Outcome').selectOption('closed');
    await expect(cards(page)).toHaveCount(4);
    await filter(page, 'Outcome').selectOption('');
    await filter(page, 'Repo').selectOption('contoso/billing-api');
    await expect(cards(page)).toHaveCount(2);
    await filter(page, 'Repo').selectOption('');
    await filter(page, 'Closed').selectOption('7');
    await expect(cards(page)).toHaveCount(5);
    await expect(filter(page, 'Repo').locator('option')).toHaveCount(6); // Any and the five repos
  });

  test('filters by a custom range of days, kept in the address, and says when the dates are out of order @AC-F02-7.2', async ({ page }, testInfo) => {
    // The fixture closes PRs 1, 3, 4, 5, 6, 8, 9, 12, 20 and 45 days before now: ten days back to four days back holds five.
    const day = (ago: number) => {
      const d = new Date(Date.now() - ago * 86_400_000);
      return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    await open(page);
    await expect(page.getByLabel('From', { exact: true })).toHaveCount(0);
    await filter(page, 'Closed').selectOption('range');
    await expect(page.getByLabel('From', { exact: true })).toBeVisible();
    await expect(cards(page)).toHaveCount(SHOWN); // no dates yet: every day
    await page.getByLabel('From', { exact: true }).fill(day(10));
    await page.getByLabel('To', { exact: true }).fill(day(4));
    await expect(cards(page)).toHaveCount(5);
    await expect(page.getByRole('status').filter({ hasText: 'closed PRs' })).toHaveText('5 of 10 closed PRs');
    expect(await here(page)).toBe(`#tab=history&days=range&from=${day(10)}&to=${day(4)}`);
    await fits(page);
    await shot(page, testInfo, 'history-custom-range');

    // A reload and a copied link open the same range.
    await page.reload();
    await expect(cards(page)).toHaveCount(5);
    await expect(page.getByLabel('From', { exact: true })).toHaveValue(day(10));

    // From after To: the screen says so, with no list; fixing it brings the list back.
    await page.getByLabel('From', { exact: true }).fill(day(2));
    await expect(page.getByRole('alert')).toHaveText('From is after To. Put the dates in order.');
    await expect(list(page)).toHaveCount(0);
    await expect(page.getByLabel('From', { exact: true })).toHaveAttribute('aria-invalid', 'true');
    await expectAccessible(page, 'range with an error');
    await page.getByLabel('From', { exact: true }).fill(day(10));
    await expect(cards(page)).toHaveCount(5);

    // A preset replaces the range and drops its dates.
    await filter(page, 'Closed').selectOption('7');
    await expect(cards(page)).toHaveCount(5);
    expect(await here(page)).toBe('#tab=history&days=7');
    await expect(page.getByLabel('From', { exact: true })).toHaveCount(0);
  });

  test('the date fields of the custom range are at least 44 px and pass the accessibility checks in both themes @AC-F02-7.4', async ({ page }) => {
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await open(page, '#tab=history&days=range');
      for (const name of ['From', 'To']) expect((await page.getByLabel(name, { exact: true }).boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await fits(page);
      await expectAccessible(page, `${scheme} custom range`);
    }
  });

  test('searches titles, and a search with no match says so and offers a way out @AC-F02-7.2', async ({ page }) => {
    await open(page);
    await page.getByRole('searchbox', { name: 'Search titles' }).fill('logging library');
    await expect(cards(page)).toHaveCount(1);
    await expect(cards(page).first()).toContainText('Bump the logging library');
    await expect.poll(() => here(page)).toContain('q=logging+library');
    await page.getByRole('searchbox', { name: 'Search titles' }).fill('zzz nothing');
    await expect(page.getByText('No closed PRs match "zzz nothing"')).toBeVisible();
    await expect(page.getByText('History fills as you work on PRs')).toHaveCount(0);
    await page.getByRole('button', { name: 'Clear filters' }).last().click();
    await expect(cards(page)).toHaveCount(SHOWN);
  });

  test('a reload and a copied link open the same filtered History @AC-F02-7.2', async ({ page }) => {
    await open(page, '#tab=history&source=ado&outcome=closed');
    await expect(cards(page)).toHaveCount(2);
    await expect(filter(page, 'Source')).toHaveValue('ado');
    await page.reload();
    await expect(cards(page)).toHaveCount(2);
    await expect(filter(page, 'Outcome')).toHaveValue('closed');
  });

  test('an empty History says it fills as I work on PRs', async ({ page }, testInfo) => {
    await page.route('**/api/v1/history?*', (route) => route.fulfill({ json: { entries: [], total: 0, repos: [], all: 0 } }));
    await open(page);
    await expect(page.getByText('No history yet')).toBeVisible();
    await expect(page.getByText('History fills as you work on PRs')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Clear filters' })).toHaveCount(0);
    await shot(page, testInfo, 'history-empty');
  });

  test('a failed load says so, changes nothing, and tries again', async ({ page }) => {
    let calls = 0;
    await page.route('**/api/v1/history?*', (route) => (++calls === 1 ? route.fulfill({ status: 500, json: { error: 'internal', message: 'The service had a problem.' } }) : route.continue()));
    await open(page);
    await expect(page.getByRole('alert')).toContainText('Could not load History');
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(cards(page)).toHaveCount(SHOWN);
  });
});

test.describe('History: a closed PR, read-only', () => {
  test('opens the PR as it was: what I did, my comments and votes, and the AI findings @AC-F02-7.2', async ({ page }, testInfo) => {
    await open(page);
    await cards(page).first().click();
    const detail = page.getByRole('article');
    await expect(detail).toBeVisible();
    await expect(detail.getByRole('heading', { name: 'Add saved filters to the queue view', exact: true })).toBeVisible();
    await expect(detail.getByText('Closed: read-only')).toBeVisible();
    await expect(detail.getByRole('heading', { name: 'What you did' })).toBeVisible();
    await expect(detail.getByText('Should an empty filter name be rejected here')).toBeVisible();
    await expect(detail.getByRole('heading', { name: 'Your votes' })).toBeVisible();
    await expect(detail.getByText('Approved', { exact: false }).first()).toBeVisible();
    await expect(detail.getByText('The AI review raised 2 findings. AI is advisory')).toBeVisible();
    await expect(detail.getByText('Filter names are not trimmed')).toBeVisible();
    // Read-only: nothing to click that would change or post anything.
    await expect(detail.getByRole('button', { name: /approve|merge|comment|reply|post|submit|delete/i })).toHaveCount(0);
    await expect(detail.getByRole('textbox')).toHaveCount(0);
    await expect(detail.getByRole('link', { name: 'Open in GitHub' })).toHaveAttribute('href', 'https://github.com/contoso/web-app/pull/96');
    await shot(page, testInfo, 'history-detail');
  });

  test('the AI state is always shown: findings, none, not run, skipped with the reason @AC-F02-7.2', async ({ page }) => {
    await open(page);
    const detail = page.getByRole('article');
    const expectations: [string, string][] = [
      ['Round invoice totals per line item', 'No AI review was run on this PR.'],
      ['Add retry with backoff to the nightly export', 'The AI review raised no findings. That is not approval'],
      ['Fix currency rounding in refunds', 'AI review skipped: Over the 5,000 line limit.'],
    ];
    for (const [title, text] of expectations) {
      await cards(page).filter({ hasText: title }).click();
      await expect(detail.getByRole('heading', { name: title, exact: true })).toBeVisible();
      await expect(detail.getByText(text)).toBeVisible();
      if (modeOf(page) !== 'wide') await closeDetail(page);
    }
  });

  test('the detail follows the layout: beside the list on a desktop, over it on a tablet, a page on a phone @AC-F02-7.4', async ({ page }) => {
    await open(page);
    const mode = modeOf(page);
    const title = 'Replace the hand-rolled date parser';
    if (mode === 'wide') {
      await expect(page.getByText('Select a closed PR')).toBeVisible();
      await cards(page).filter({ hasText: title }).click();
      await expect(page.getByRole('article')).toBeVisible();
      await expect(cards(page).first()).toBeVisible();
    } else {
      await cards(page).filter({ hasText: title }).click();
      await expect(page.getByRole('article')).toBeVisible();
      if (mode === 'narrow') {
        await expect(list(page)).toBeHidden();
        await closeDetail(page);
      } else {
        await closeDetail(page);
        await expect(page.getByRole('article')).toHaveCount(0);
      }
    }
    await fits(page);
  });

  test('on a phone, browser Back from a closed PR returns to the list with its filters', async ({ page }) => {
    test.skip(modeOf(page) !== 'narrow', 'a phone-only flow');
    await open(page, '#tab=history&outcome=closed');
    await expect(cards(page)).toHaveCount(4);
    await cards(page).first().click();
    await expect(page.getByRole('article')).toBeVisible();
    expect(await here(page)).toContain('sel=');
    await page.goBack();
    await expect(cards(page)).toHaveCount(4);
    expect(await here(page)).toBe('#tab=history&outcome=closed');
  });

  test('a PR that left History (reopened or past retention) says so instead of failing', async ({ page }) => {
    await page.goto(`/?token=${token}#tab=history&sel=gh%3Agone%2F1%231`);
    await expect(page.getByText('This PR is no longer in History')).toBeVisible();
    await expect(page.getByText('reopened on the platform')).toBeVisible();
  });
});

test.describe('History: every screen, every device', () => {
  test('the list and the detail fit this width and pass the accessibility checks in both themes @AC-F02-7.4', async ({ page }, testInfo) => {
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await open(page);
      await expect(cards(page)).toHaveCount(SHOWN);
      await fits(page);
      await expectAccessible(page, `${scheme} list`);
      await cards(page).first().click();
      await expect(page.getByRole('article')).toBeVisible();
      await fits(page);
      await expectAccessible(page, `${scheme} detail`);
      if (scheme === 'dark') await shot(page, testInfo, 'history-detail-dark');
    }
  });

  test('touch targets of the filters and the cards are at least 44 px @AC-F02-7.4', async ({ page }) => {
    await open(page);
    for (const name of ['Outcome', 'Source', 'Repo', 'Closed']) expect((await filter(page, name).boundingBox())?.height).toBeGreaterThanOrEqual(44);
    expect((await page.getByRole('searchbox', { name: 'Search titles' }).boundingBox())?.height).toBeGreaterThanOrEqual(44);
    expect((await cards(page).first().boundingBox())?.height).toBeGreaterThanOrEqual(44);
  });

  test('[AC-F18-4.1] History is in the main navigation and keeps its place on a reload', async ({ page }) => {
    await page.goto(`/?token=${token}`);
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'History' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible();
    expect(await here(page)).toBe('#tab=history');
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'History' })).toHaveAttribute('aria-current', 'page');
  });
});
