import { expect, test, type Page } from '@playwright/test';
import { expectAccessible } from '../support/a11y.js';
import { shot as takeShot } from '../support/shots.js';

// F18 story 8, sample data (AC-F18-8.9 to 8.13): the real queue, Focus and History over made-up pull requests the service serves under
// `/sample`, read-only, labelled on every screen, never mixed with real data, one click to leave. These specs run against a development
// server of their own (`SAMPLE_PORT` in playwright.config.ts) that no other spec adds a source to.

test.use({ reducedMotion: 'reduce' });
const token = process.env.PRDASH_TOKEN ?? 'e2e-launch-token';
const BANNER = 'Made-up pull requests. Nothing here is real or saved.';
const SCREENS = ['focus', 'queue', 'history', 'health', 'settings'] as const;
const shot = (page: Page, testInfo: { project: { name: string }; title: string }, name: string) => takeShot(page, testInfo, '', name, { fullPage: true });

/** The tab chose sample data, as the offer's button does (D18: the choice lives in the tab's session storage). */
const inSample = (page: Page) => page.addInitScript(() => window.sessionStorage.setItem('prdash.sample', '1'));
const open = async (page: Page, tab: string, theme?: 'light' | 'dark') => {
  if (theme !== undefined) await page.addInitScript((t) => window.localStorage.setItem('prdash.theme', t), theme);
  await page.goto(`/?token=${token}#tab=${tab}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
};
/** The real data state says what the offer needs to be shown: a service with no source. */
const noSource = (page: Page) => page.route('**/api/v1/data-state', (route) => route.fulfill({ json: { phase: 'no-source', sources: [], openPrs: null } }));
const rows = (page: Page, label: string) => page.getByRole('listbox', { name: label }).getByRole('option');

test.describe('sample data @AC-F18-8.9', () => {
  test('is offered only when no source is connected, and starts on one click', async ({ page }, testInfo) => {
    await noSource(page);
    await open(page, 'health');
    await expect(page.getByText('No source yet')).toBeVisible();
    await shot(page, testInfo, 'sample-offer');
    await page.getByRole('button', { name: 'Try with sample data' }).click();
    await expect(page.getByText(BANNER)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try with sample data' })).toHaveCount(0);
    expect(await page.evaluate(() => window.sessionStorage.getItem('prdash.sample'))).toBe('1');
  });

  test('is not offered when a source is connected, nor while the first sync reads', async ({ page }) => {
    await page.route('**/api/v1/data-state', (route) => route.fulfill({ json: { phase: 'ready', sources: [{ sourceId: 'gh:a', displayName: 'Contoso', state: 'synced', credential: 'ok' }], openPrs: 3 } }));
    await open(page, 'health');
    await expect(page.getByText('No team data yet')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try with sample data' })).toHaveCount(0);
    await page.unroute('**/api/v1/data-state');
    await page.route('**/api/v1/data-state', (route) => route.fulfill({ json: { phase: 'first-sync', sources: [{ sourceId: 'gh:a', displayName: 'Contoso', state: 'syncing', credential: 'unknown' }], openPrs: null } }));
    await page.reload();
    await expect(page.getByText('Reading your pull requests from Contoso')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try with sample data' })).toHaveCount(0);
  });
});

test.describe('every screen carries the label @AC-F18-8.10', () => {
  for (const theme of ['light', 'dark'] as const) {
    for (const tab of SCREENS) {
      test(`${tab}, ${theme}: labelled, titled, accessible`, async ({ page }, testInfo) => {
        await inSample(page);
        await open(page, tab, theme);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await expect(page.getByText(BANNER)).toBeVisible();
        await expect(page).toHaveTitle(/^Sample data: /);
        await expect(page.getByRole('button', { name: 'Leave sample data' })).toBeVisible();
        if (tab === 'queue') await expect(rows(page, 'Pull requests').first()).toBeVisible();
        if (tab === 'history') await expect(rows(page, 'Closed pull requests').first()).toBeVisible();
        await expectAccessible(page, `${tab}, sample data, ${theme}`);
        if (theme === 'light' && tab !== 'settings') await shot(page, testInfo, `sample-${tab}`);
      });
    }
  }

  test('the queue and History list made-up pull requests from both platforms, with links to hosts that do not exist', async ({ page }) => {
    await inSample(page);
    await open(page, 'queue&view=all');
    await expect(rows(page, 'Pull requests').first()).toBeVisible();
    const hrefs = await page.locator('a[href*="sample.invalid"]').evaluateAll((els) => els.map((e) => (e as HTMLAnchorElement).href));
    expect(hrefs.length).toBeGreaterThan(0);
    expect(hrefs.some((h) => h.includes('github.sample.invalid'))).toBe(true);
    expect(hrefs.some((h) => h.includes('dev.azure.sample.invalid'))).toBe(true);
  });

  test('a link to a platform does nothing', async ({ page }) => {
    await inSample(page);
    await open(page, 'queue&view=all');
    await expect(rows(page, 'Pull requests').first()).toBeVisible();
    const link = page.locator('a[href*="sample.invalid"]').first();
    await expect(link).toBeAttached();
    const popups: string[] = [];
    page.on('popup', (p) => popups.push(p.url()));
    const before = page.url();
    await link.click({ force: true });
    expect(page.url()).toBe(before);
    expect(popups).toEqual([]);
  });
});

test.describe('nothing real is touched @AC-F18-8.11', () => {
  test('a walk through every screen sends only reads, only to this service, and only the data screens read /sample', async ({ page }) => {
    const seen: { method: string; url: URL }[] = [];
    page.on('request', (r) => seen.push({ method: r.method(), url: new URL(r.url()) }));
    await inSample(page);
    for (const tab of SCREENS) await open(page, tab);
    await open(page, 'queue&view=all');
    await rows(page, 'Pull requests').first().click();
    await page.waitForLoadState('networkidle');
    const origin = new URL(page.url()).origin;
    const calls = seen.filter((c) => !/\.(js|css|svg|png|woff2?|ico|map)$/.test(c.url.pathname) && !c.url.protocol.startsWith('data') && !c.url.protocol.startsWith('blob'));
    expect(calls.filter((c) => c.url.origin !== origin && c.url.protocol.startsWith('http')).map((c) => c.url.href)).toEqual([]);
    expect(calls.filter((c) => c.method !== 'GET' && c.url.pathname.startsWith('/api/')).map((c) => `${c.method} ${c.url.pathname}`)).toEqual([]);
    // The data screens read the sample, never the real queue, Focus or History.
    // (Settings, the queue's "Show draft PRs" switch included, always reads the real service.)
    const real = calls.filter((c) => /^\/api\/v1\/(queue|focus|history)/.test(c.url.pathname) && c.url.pathname !== '/api/v1/queue/settings').map((c) => c.url.pathname);
    expect(real).toEqual([]);
    expect(calls.some((c) => c.url.pathname.startsWith('/sample/api/v1/queue'))).toBe(true);
    expect(calls.some((c) => c.url.pathname.startsWith('/sample/api/v1/history'))).toBe(true);
    // And no source was added by looking.
    expect(await (await page.request.get(`/api/v1/sources?token=${token}`)).json()).toMatchObject({ sources: [] });
  });

  test('a write sent to /sample is refused and changes nothing', async ({ page }) => {
    await open(page, 'queue');
    const res = await page.request.post('/sample/api/v1/queue/settings', { data: { showDrafts: true } });
    expect(res.status()).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'sample-data' });
    expect(await (await page.request.get('/api/v1/queue/settings')).json()).toMatchObject({ showDrafts: false });
  });
});

test.describe('sample data ends @AC-F18-8.12', () => {
  test('when a source is connected elsewhere: the next read says so and the label and the rows go', async ({ page }) => {
    await inSample(page);
    let connected = false;
    await page.route('**/api/v1/sources', (route) => (connected ? route.fulfill({ json: { sources: [{ id: 'gh:github.sample', platform: 'github', edition: 'ghes', baseUrl: 'https://ghe.contoso.test', displayName: 'Contoso', addedAt: 1, access: 'ok', nodes: [] }] } }) : route.fallback()));
    await open(page, 'queue');
    await expect(page.getByText(BANNER)).toBeVisible();
    connected = true;
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(page.getByText(BANNER)).toHaveCount(0, { timeout: 15_000 });
    expect(await page.evaluate(() => window.sessionStorage.getItem('prdash.sample'))).toBeNull();
    expect(await page.title()).not.toMatch(/^Sample data/);
  });
});

test.describe('one click leaves @AC-F18-8.13', () => {
  test('Leave sample data returns to the empty state, and Connect a source in the banner opens Settings', async ({ page }) => {
    await noSource(page);
    await inSample(page);
    await open(page, 'health');
    await page.getByRole('button', { name: 'Leave sample data' }).click();
    await expect(page.getByText(BANNER)).toHaveCount(0);
    await expect(page.getByText('No source yet')).toBeVisible();
    await page.getByRole('button', { name: 'Try with sample data' }).click();
    await page.getByRole('button', { name: 'Connect a source' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await expect(page.getByText(BANNER)).toHaveCount(0);
  });

  test('a new tab does not inherit the choice, and a reload keeps it', async ({ page, context }) => {
    await inSample(page);
    await open(page, 'queue');
    await page.reload();
    await expect(page.getByText(BANNER)).toBeVisible();
    const other = await context.newPage();
    await other.goto(`/?token=${token}#tab=queue`);
    await expect(other.getByRole('heading', { level: 1, name: 'Full queue' })).toBeVisible();
    await expect(other.getByText(BANNER)).toHaveCount(0);
  });
});
