import AxeBuilder from '@axe-core/playwright';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { expect, test, type Page } from '@playwright/test';
import { AXE_TAGS, noSidewaysScroll, shot, token } from './helpers.js';

// The Synced chip (F01 US2, T019): the real service and a mock GitHub for the Sync now flow, and the status route answered by
// the test for the states that need a clock or a failure to be seen. Every state is shot at the three widths.
test.use({ reducedMotion: 'reduce' });

const chip = (page: Page) => page.locator('.sync-chip');

type Status = { sourceId: string; displayName: string; state: string; lastGoodSyncAt: number | null; staleAgeMs: number | null; reason?: string; resumeAt?: number };
const now = () => Date.now();
const source = (state: string, over: Partial<Status> = {}): Status => {
  const good = state === 'never' ? null : now() - (state === 'stale' ? 40 : 4) * 60_000;
  return { sourceId: 'gh:ghe.contoso.test', displayName: 'ghe.contoso.test', state, lastGoodSyncAt: good, staleAgeMs: good === null ? null : now() - good, ...over };
};

/** The page, with the service answering the status route as the test says. */
async function openWith(page: Page, sources: Status[]) {
  await page.route('**/api/v1/sync/status', (route) => route.fulfill({ json: { sources } }));
  await page.goto(`/?token=${token}#tab=queue`);
  await expect(chip(page)).toBeVisible();
}

/** Every visible control in the bar is at least 44 px tall, and nothing in the bar runs past the window. */
async function barFits(page: Page) {
  const bad = await page.evaluate(() => {
    const bar = document.querySelector<HTMLElement>('.app-top');
    if (bar === null) return ['no top bar'];
    const out: string[] = [];
    for (const el of Array.from(bar.querySelectorAll<HTMLElement>('button, a, input'))) {
      if (el.offsetParent === null) continue;
      const r = el.getBoundingClientRect();
      if (r.height < 43.5) out.push(`${el.textContent?.trim() || el.getAttribute('aria-label')} is ${r.height}px tall`);
      if (r.right > document.documentElement.clientWidth + 0.5) out.push(`${el.textContent?.trim() || el.getAttribute('aria-label')} runs past the window`);
    }
    return out;
  });
  expect(bad).toEqual([]);
  await noSidewaysScroll(page);
}

test.describe('the Synced chip, by state', () => {
  const states: [string, Status[], RegExp][] = [
    ['synced', [source('synced')], /Synced 4 minutes ago/],
    ['syncing', [source('syncing')], /Syncing/],
    ['partial', [source('partial', { reason: 'rate limited', resumeAt: now() + 8 * 60_000 })], /Partial sync, retrying at \d{1,2}:\d{2}/],
    ['stale', [source('stale')], /Stale: synced 40 minutes ago/],
    ['failed', [source('failed', { reason: 'could not reach the host' })], /Sync failed/],
  ];
  for (const [state, sources, text] of states) {
    test(`says ${state}, fits the bar, and has no accessibility violations`, async ({ page }, testInfo) => {
      await openWith(page, sources);
      await expect(chip(page)).toHaveAttribute('data-state', state);
      await expect(chip(page)).toContainText(text);
      await barFits(page);
      await shot(page, testInfo, `chip-${state}`);
      expect((await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations).toEqual([]);
    });
  }

  test('keeps a source that is failing in view when another is fine, and lists each for a screen reader', async ({ page }) => {
    await openWith(page, [source('synced'), source('failed', { sourceId: 'ado:dev.azure.com/contoso', displayName: 'contoso', reason: 'sign-in expired' })]);
    await expect(chip(page)).toHaveAttribute('data-state', 'failed');
    const detail = page.locator('#sync-chip-detail');
    await expect(detail).toContainText('ghe.contoso.test: synced 4 minutes ago');
    await expect(detail).toContainText('contoso: sync failed (sign-in expired)');
  });

  test('shows nothing in the bar when no source is connected', async ({ page }) => {
    await page.route('**/api/v1/sync/status', (route) => route.fulfill({ json: { sources: [] } }));
    await page.goto(`/?token=${token}#tab=queue`);
    await expect(page.getByRole('link', { name: 'PR Review Dash' })).toBeVisible();
    await expect(chip(page)).toHaveCount(0);
  });
});

test.describe('Sync now against the mock platform', () => {
  let github: MockGithub;
  let url = '';
  let sourceId = '';

  test.beforeEach(async ({ page }) => {
    github = await createMockGithub({ scenario: JSON.parse(JSON.stringify(loadScenario('default'))) });
    url = await github.listen(0);
    await page.goto(`/?token=${token}#tab=queue`);
    const added = await page.request.post('/api/v1/sources', { data: { platform: 'github', edition: 'ghes', url } });
    expect(added.ok()).toBe(true);
    sourceId = ((await added.json()) as { id: string }).id;
  });
  test.afterEach(async ({ page }) => {
    await page.request.post('/api/v1/sources/remove', { data: { id: sourceId } });
    await github.close();
  });

  // The service is shared by every project of the run, so the chip here shows this test's own source only.
  const onlyMine = (page: Page) =>
    page.route('**/api/v1/sync/status', async (route) => {
      const res = await route.fetch();
      const body = (await res.json()) as { sources: { sourceId: string }[] };
      await route.fulfill({ json: { sources: body.sources.filter((s) => s.sourceId === sourceId) } });
    });

  test('[AC-F01-2.1] [AC-F01-2.2] shows when it last synced, runs a poll when clicked, and updates when it finishes', async ({ page }, testInfo) => {
    await onlyMine(page);
    await page.reload();
    await expect(chip(page)).toHaveAttribute('data-state', 'never');
    await expect(chip(page)).toContainText('Not synced yet');
    await shot(page, testInfo, 'chip-before-sync');

    const asked = page.waitForRequest((r) => r.url().endsWith('/api/v1/sync/now') && r.method() === 'POST');
    await chip(page).click();
    await asked;
    await expect(chip(page)).toHaveAttribute('data-state', 'synced', { timeout: 30_000 });
    await expect(chip(page)).toContainText(/Synced (just now|\d+ minutes? ago)/);
    expect(github.writeLog.list()).toEqual([]);
    await barFits(page);
    await shot(page, testInfo, 'chip-after-sync');
  });
  test('[AC-F01-2.2] the browser opens the live channel with its cookie, and the chip reads again because the channel said so, not because of its timer', async ({ page }, testInfo) => {
    await onlyMine(page);
    // Everything is collected from the moment the socket opens (a frame can arrive before a later listener is added), and no step
    // waits on timing: each waits for the thing it needs. The chip's own timer is 30 s, far beyond every wait here, so a status read
    // that follows the `invalidate` frame came over the socket. The source's state is not assumed (a removed source of the same
    // address can leave one behind in the shared service), so the proof is the frame and the read, not "never" turning into "synced".
    const frames: { type: string; keys?: string[] }[] = [];
    let socketUrl = '';
    page.on('websocket', (ws) => {
      if (!ws.url().endsWith('/api/v1/live')) return;
      socketUrl = ws.url();
      ws.on('framereceived', (f) => frames.push(JSON.parse(String(f.payload)) as { type: string; keys?: string[] }));
    });
    let statusReads = 0;
    page.on('request', (r) => {
      if (r.url().endsWith('/api/v1/sync/status')) statusReads += 1;
    });
    await page.reload();
    await expect(chip(page)).toBeVisible();
    await expect.poll(() => frames.some((m) => m.type === 'hello'), { message: 'the channel says hello', timeout: 20_000 }).toBe(true);
    expect(new URL(socketUrl).search, 'the token is not in the socket address: the cookie carries it').toBe('');

    const readsBefore = statusReads;
    const started = await page.request.post('/api/v1/sync/now', { data: { sourceId } });
    expect(started.ok()).toBe(true);
    await expect.poll(() => frames.some((m) => m.type === 'invalidate' && m.keys?.includes('sync.status') === true), { message: 'the channel says the status changed', timeout: 25_000 }).toBe(true);
    await expect.poll(() => statusReads, { message: 'the chip read the status again after the frame', timeout: 10_000 }).toBeGreaterThan(readsBefore);
    await expect(chip(page)).toHaveAttribute('data-state', 'synced', { timeout: 20_000 });
    await barFits(page);
    await shot(page, testInfo, 'chip-live-update');
  });
  test('[AC-F01-3.2] with the network down the chip says the data is stale and why, and the next poll that gets through clears it', async ({ page }, testInfo) => {
    await onlyMine(page);
    await page.reload();
    await chip(page).click();
    await expect(chip(page)).toHaveAttribute('data-state', 'synced', { timeout: 30_000 });

    // The platform goes away: the app still opens (a reload) and says how old what it shows is, and why.
    github.faults.add({ kind: 'offline', mode: 'reset' });
    await page.reload();
    await expect(chip(page)).toHaveAttribute('data-state', 'synced');
    await chip(page).click();
    await expect(chip(page)).toHaveAttribute('data-state', 'stale', { timeout: 30_000 });
    await expect(chip(page)).toContainText(/Stale: synced (just now|\d+ minutes? ago)/);
    await expect(page.locator('#sync-chip-detail')).toContainText('platform unreachable');
    await barFits(page);
    await shot(page, testInfo, 'chip-offline-stale');

    // It asks again on the next tick, and a poll that goes through clears the mark.
    github.faults.clear();
    await chip(page).click();
    await expect(chip(page)).toHaveAttribute('data-state', 'synced', { timeout: 30_000 });
  });
});
