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
  test('[AC-F01-2.2] the browser opens the live channel with its cookie, and the chip updates from it, not from its timer', async ({ page }, testInfo) => {
    await onlyMine(page);
    // The chip re-reads on its own only every 30 s; a poll that another client starts must show within seconds, so it came over the socket.
    const opened = page.waitForEvent('websocket', (ws) => ws.url().endsWith('/api/v1/live'));
    await page.reload();
    const socket = await opened;
    expect(new URL(socket.url()).search, 'the token is not in the socket address: the cookie carries it').toBe('');
    const hello = await socket.waitForEvent('framereceived');
    expect(JSON.parse(String(hello.payload))).toMatchObject({ type: 'hello' });
    await expect(chip(page)).toHaveAttribute('data-state', 'never');
    const frames: string[] = [];
    socket.on('framereceived', (f) => frames.push(String(f.payload)));

    const began = Date.now();
    const started = await page.request.post('/api/v1/sync/now', { data: { sourceId } });
    expect(started.ok()).toBe(true);
    await expect(chip(page)).toHaveAttribute('data-state', 'synced', { timeout: 30_000 });
    // The chip's own timer is 30 s; the channel says so within seconds even on a slow runner.
    expect(Date.now() - began).toBeLessThan(10_000);
    expect(frames.map((f) => JSON.parse(f) as { type: string; keys?: string[] }).some((m) => m.type === 'invalidate' && m.keys?.includes('sync.status') === true)).toBe(true);
    await barFits(page);
    await shot(page, testInfo, 'chip-live-update');
  });
});
