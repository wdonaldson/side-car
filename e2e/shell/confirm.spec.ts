import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { noSidewaysScroll, open, shot } from './helpers.js';

// The confirmation dialog (F18, AC-F18-2.2) rendered by the dev harness at /__dev/primitives/: focus on the action-named
// primary, Tab stays inside, Esc or Cancel+Enter cancels, focus returns to the opener. Phone (390), tablet (768),
// desktop (1440), both themes. No animation, so measured boxes are the settled ones.
test.use({ reducedMotion: 'reduce' });

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const opener = (page: Page) => page.getByRole('button', { name: 'Approve', exact: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Approve billing-api#412?' });
const result = (page: Page) => page.getByTestId('confirm-result');

const show = async (page: Page, query = '') => {
  await open(page, query);
  await opener(page).focus();
  await opener(page).click();
  await expect(dialog(page)).toBeVisible();
};

test.describe('confirmation dialog @AC-F18-2.2', () => {
  test('opens with focus on the action-named primary, and Tab stays inside, both ways', async ({ page }, testInfo) => {
    await show(page);
    await expect(dialog(page).getByRole('button', { name: 'Approve pull request' })).toBeFocused();
    await expect(dialog(page).getByRole('button', { name: 'Cancel' })).toBeVisible();
    await noSidewaysScroll(page);
    await shot(page, testInfo, 'confirm');
    for (let i = 0; i < 8; i += 1) {
      await page.keyboard.press('Tab');
      expect(await dialog(page).evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }
    for (let i = 0; i < 8; i += 1) {
      await page.keyboard.press('Shift+Tab');
      expect(await dialog(page).evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }
  });

  test('Esc cancels and focus returns to the opener', async ({ page }) => {
    await show(page);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect(opener(page)).toBeFocused();
    await expect(result(page)).toHaveText('Cancelled.');
  });

  test('Cancel focused, then Enter cancels and does not confirm', async ({ page }) => {
    await show(page);
    await dialog(page).getByRole('button', { name: 'Cancel' }).focus();
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toBeHidden();
    await expect(opener(page)).toBeFocused();
    await expect(result(page)).toHaveText('Cancelled.');
  });

  test('Enter on the primary confirms once', async ({ page }) => {
    await show(page);
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toBeHidden();
    await expect(result(page)).toHaveText('Approved billing-api#412.');
    await expect(opener(page)).toBeFocused();
  });

  test('its buttons are at least 44 px', async ({ page }) => {
    await show(page);
    for (const name of ['Approve pull request', 'Cancel', 'Close']) {
      const box = await dialog(page).getByRole('button', { name, exact: true }).boundingBox();
      expect(box?.height, `${name} height`).toBeGreaterThanOrEqual(43.5);
      expect(box?.width, `${name} width`).toBeGreaterThanOrEqual(43.5);
    }
  });

  for (const theme of ['light', 'dark']) {
    test(`passes axe, ${theme}`, async ({ page }) => {
      await show(page, `&theme=${theme}`);
      const found = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
      expect(found.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    });
  }
});
