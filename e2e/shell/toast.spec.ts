import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { noSidewaysScroll, open, shot } from './helpers.js';

// The Undo toast (F18, AC-F18-3.6) in the dev harness at /__dev/primitives/: six seconds, paused on focus or
// hover, announced politely, Esc dismisses, one at a time, Undo restores. Phone (390), tablet (768), desktop (1440).
test.use({ reducedMotion: 'reduce' });

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const archive = (page: Page) => page.getByRole('button', { name: 'Archive', exact: true });
const toast = (page: Page) => page.locator('.ui-toast');
const result = (page: Page) => page.getByTestId('confirm-result');

test.describe('undo toast @AC-F18-3.6', () => {
  test('offers Undo in a polite live region, and Undo restores the previous state', async ({ page }, testInfo) => {
    await open(page);
    await archive(page).click();
    await expect(page.getByTestId('toast-region')).toHaveAttribute('aria-live', 'polite');
    await expect(toast(page)).toBeVisible();
    await expect(result(page)).toHaveText('Archived.');
    const undo = toast(page).getByRole('button', { name: 'Undo' });
    const box = await undo.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(43.5);
    await noSidewaysScroll(page);
    const frame = await toast(page).boundingBox();
    const viewport = page.viewportSize() as { width: number; height: number };
    expect(frame?.x).toBeGreaterThanOrEqual(-0.5);
    expect((frame?.x ?? 0) + (frame?.width ?? 0)).toBeLessThanOrEqual(viewport.width + 0.5);
    // Styled and placed: fixed at the bottom edge, inside the window, not flowing under the page.
    expect((frame?.y ?? 0) + (frame?.height ?? 0)).toBeLessThanOrEqual(viewport.height + 0.5);
    expect((frame?.y ?? 0) + (frame?.height ?? 0)).toBeGreaterThan(viewport.height - 80);
    await shot(page, testInfo, 'toast');
    await undo.click();
    await expect(result(page)).toHaveText('Archive undone.');
    await expect(toast(page)).toBeHidden();
  });

  test('goes away by itself after 6 seconds', async ({ page }) => {
    await page.clock.install();
    await open(page);
    await archive(page).click();
    await expect(toast(page)).toBeVisible();
    await page.clock.fastForward(5500);
    await expect(toast(page)).toBeVisible();
    await page.clock.fastForward(1000);
    await expect(toast(page)).toBeHidden();
  });

  test('is held while focus is on it, and Esc dismisses it without undoing', async ({ page }) => {
    await page.clock.install();
    await open(page);
    await archive(page).click();
    await toast(page).getByRole('button', { name: 'Undo' }).focus();
    await page.clock.fastForward(20_000);
    await expect(toast(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(toast(page)).toBeHidden();
    await expect(result(page)).toHaveText('Archived.');
  });

  for (const theme of ['light', 'dark']) {
    test(`passes axe, ${theme}`, async ({ page }) => {
      await open(page, `&theme=${theme}`);
      await archive(page).click();
      await expect(toast(page)).toBeVisible();
      const found = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
      expect(found.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    });
  }
});
