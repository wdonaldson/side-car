import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { noSidewaysScroll, open, shot } from './helpers.js';

// The sync states of a list (F18, AC-F18-3.3 and 3.8) forced in the dev harness at /__dev/primitives/ with `?sync=`:
// the state is shown with what to do, and the cached rows stay readable. Phone (390), tablet (768), desktop (1440).
test.use({ reducedMotion: 'reduce' });

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const CASES = [
  { kind: 'syncing', role: 'status', title: 'Syncing GitHub (contoso)', action: null },
  { kind: 'failed', role: 'alert', title: 'Could not sync GitHub (contoso)', action: 'Try again' },
  { kind: 'rate-limited', role: 'status', title: 'GitHub (contoso) is limiting requests', action: null },
  { kind: 'expired', role: 'alert', title: 'Your GitHub (contoso) sign-in has expired', action: 'Reconnect' },
  { kind: 'offline', role: 'status', title: 'You are offline', action: 'Check again' },
  { kind: 'partial', role: 'status', title: 'Partly synced', action: 'Sync again' },
] as const;

test.describe('sync states @AC-F18-3.3 @AC-F18-3.8', () => {
  for (const c of CASES) {
    test(`${c.kind}: shown with what to do, and the cached rows stay readable`, async ({ page }, testInfo) => {
      await open(page, `&sync=${c.kind}`);
      const notice = page.locator(`.ui-notice[data-kind="${c.kind}"]`);
      await expect(notice).toBeVisible();
      await expect(notice).toContainText(c.title);
      await expect(notice).toContainText(/cached|already|stay|still|rest/i);
      await expect(page.getByRole('listbox', { name: 'Pull requests' })).toBeVisible();
      await expect(page.getByRole('listbox', { name: 'Pull requests' }).getByRole('option').first()).toBeVisible();
      if (c.action !== null) {
        const button = notice.getByRole('button', { name: c.action });
        await expect(button).toBeVisible();
        const box = await button.boundingBox();
        expect(box?.height).toBeGreaterThanOrEqual(43.5);
        await button.click();
        await expect(page.getByTestId('confirm-result')).toHaveText(c.action === 'Reconnect' ? 'Reconnecting.' : 'Retrying.');
      } else {
        await expect(notice.getByRole('button')).toHaveCount(0);
      }
      await noSidewaysScroll(page);
      await shot(page, testInfo, `sync-${c.kind}`);
    });
  }

  for (const theme of ['light', 'dark']) {
    test(`every state passes axe, ${theme}`, async ({ page }) => {
      for (const c of CASES) {
        await open(page, `&sync=${c.kind}&theme=${theme}`);
        await expect(page.locator(`.ui-notice[data-kind="${c.kind}"]`)).toBeVisible();
        const found = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
        expect(found.violations.map((v) => `${c.kind}: ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
      }
    });
  }
});
