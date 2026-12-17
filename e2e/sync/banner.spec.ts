import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { AXE_TAGS, noSidewaysScroll, openSources, shot, token } from './helpers.js';

// The sync notice above every list and panel (F18 T016, AC-F18-3.3 and 3.8) over the real Full queue and Sources panel. The
// service answers the status route as the test says, so each state is seen at the three widths without waiting on a clock
// or breaking a mock. The notice sits beside the screen: the cached rows stay readable.
test.use({ reducedMotion: 'reduce' });

type Status = { sourceId: string; displayName: string; state: string; lastGoodSyncAt: number | null; staleAgeMs: number | null; reason?: string; resumeAt?: number };
const source = (state: string, over: Partial<Status> = {}): Status => {
  const good = Date.now() - 4 * 60_000;
  return { sourceId: 'gh:ghe.contoso.test', displayName: 'ghe.contoso.test', state, lastGoodSyncAt: good, staleAgeMs: 4 * 60_000, ...over };
};

const notice = (page: Page) => page.locator('.ui-notice');
const cards = (page: Page) => page.getByRole('listbox', { name: 'Pull requests' }).getByRole('option');

const answer = (page: Page, sources: Status[]) => page.route('**/api/v1/sync/status', (route) => route.fulfill({ json: { sources } }));

const STATES: { kind: string; sources: Status[]; title: RegExp; action?: string }[] = [
  { kind: 'failed', sources: [source('failed', { reason: 'platform unreachable' })], title: /Could not sync ghe\.contoso\.test/, action: 'Try again' },
  { kind: 'expired', sources: [source('failed', { reason: 'credential rejected' })], title: /Your ghe\.contoso\.test sign-in has expired/, action: 'Reconnect' },
  { kind: 'rate-limited', sources: [source('partial', { reason: 'rate-limited', resumeAt: Date.now() + 8 * 60_000 })], title: /ghe\.contoso\.test is limiting requests/ },
  { kind: 'partial', sources: [source('partial', { reason: 'stopped' })], title: /Partly synced/, action: 'Sync again' },
];

test.describe('the sync notice on the Full queue', () => {
  for (const s of STATES) {
    test(`@AC-F18-3.3 ${s.kind}: says what is wrong and what to do, and the cached rows stay readable`, async ({ page }, testInfo) => {
      await answer(page, s.sources);
      await page.goto(`/?token=${token}#tab=queue&view=all`);
      await expect(cards(page).first()).toBeVisible();
      await expect(notice(page)).toHaveAttribute('data-kind', s.kind);
      await expect(notice(page)).toContainText(s.title);
      await expect(notice(page)).toContainText(/cached|stays readable/);
      expect(await cards(page).count()).toBeGreaterThan(5);
      if (s.action !== undefined) {
        const button = notice(page).getByRole('button', { name: s.action });
        await expect(button).toBeVisible();
        expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5);
      }
      await noSidewaysScroll(page);
      await shot(page, testInfo, `notice-queue-${s.kind}`);
      expect((await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations).toEqual([]);
    });
  }

  test('@AC-F18-3.3 Try again runs a poll now, and the notice goes when the source is well', async ({ page }) => {
    let sources: Status[] = [source('failed', { reason: 'platform unreachable' })];
    const asked: unknown[] = [];
    await page.route('**/api/v1/sync/status', (route) => route.fulfill({ json: { sources } }));
    await page.route('**/api/v1/sync/now', async (route) => {
      asked.push(route.request().postDataJSON());
      sources = [source('synced')];
      await route.fulfill({ json: { sources: [{ sourceId: 'gh:ghe.contoso.test', outcome: 'started' }] } });
    });
    await page.goto(`/?token=${token}#tab=queue&view=all`);
    await notice(page).getByRole('button', { name: 'Try again' }).click();
    await expect(notice(page)).toHaveCount(0);
    expect(asked).toEqual([{}]);
    await expect(cards(page).first()).toBeVisible();
  });

  test('@AC-F18-3.3 Reconnect takes the user to Settings, where the credential is set, and posts nothing', async ({ page }) => {
    await answer(page, [source('failed', { reason: 'credential rejected' })]);
    let polled = 0;
    await page.route('**/api/v1/sync/now', (route) => {
      polled += 1;
      return route.fulfill({ json: { sources: [] } });
    });
    await page.goto(`/?token=${token}#tab=queue&view=all`);
    await notice(page).getByRole('button', { name: 'Reconnect' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    expect(await page.evaluate(() => window.location.hash)).toBe('#tab=settings');
    expect(polled).toBe(0);
  });

  test('@AC-F18-3.8 offline: says so with how old the list is, keeps the rows, and goes when the network is back', async ({ page, context }, testInfo) => {
    await answer(page, [source('synced')]);
    await page.goto(`/?token=${token}#tab=queue&view=all`);
    await expect(cards(page).first()).toBeVisible();
    await expect(notice(page)).toHaveCount(0);
    await context.setOffline(true);
    await expect(notice(page)).toHaveAttribute('data-kind', 'offline');
    await expect(notice(page)).toContainText('Showing the list as cached 4 minutes ago');
    expect(await cards(page).count()).toBeGreaterThan(5);
    await noSidewaysScroll(page);
    await shot(page, testInfo, 'notice-queue-offline');
    expect((await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations).toEqual([]);
    await context.setOffline(false);
    await expect(notice(page)).toHaveCount(0);
  });

  test('@AC-F18-3.3 a well source shows no notice at all', async ({ page }) => {
    await answer(page, [source('synced')]);
    await page.goto(`/?token=${token}#tab=queue&view=all`);
    await expect(cards(page).first()).toBeVisible();
    await expect(notice(page)).toHaveCount(0);
  });
});

test.describe('the sync notice on Sources', () => {
  test('@AC-F18-3.3 a failing source is said above the Sources panel, and the panel stays usable', async ({ page }, testInfo) => {
    await answer(page, [source('failed', { reason: 'platform unreachable' })]);
    await openSources(page);
    await expect(notice(page)).toHaveAttribute('data-kind', 'failed');
    await expect(page.getByRole('heading', { level: 2, name: 'Sources' })).toBeVisible();
    await noSidewaysScroll(page);
    await shot(page, testInfo, 'notice-sources-failed');
    expect((await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations).toEqual([]);
  });
});
