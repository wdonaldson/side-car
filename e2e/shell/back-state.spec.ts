import { expect, test, type Page } from '@playwright/test';
import { modeOf, token } from './helpers.js';

// "← Back" restores the place as it was (AC-F18-1.1, F18 T003): the tab, the view, the selection and the scroll, here
// of the Full queue's own list, which scrolls inside its pane and not in the page. Over the dev fixture (50 PRs).
// Phone (390), tablet (768), desktop (1440).
test.use({ reducedMotion: 'reduce' });

const here = (page: Page) => page.evaluate(() => window.location.hash);
const list = (page: Page) => page.getByRole('listbox', { name: 'Pull requests' });
const middle = (page: Page) => page.locator('.split-middle');
const scrolled = (page: Page) => middle(page).evaluate((el) => el.scrollTop);

test.describe('Back restores the Full queue as it was', () => {
  test('@AC-F18-1.1 the view, the selected PR and the list scroll come back after Settings', async ({ page }) => {
    await page.goto(`/?token=${token}#tab=queue&view=all`);
    await expect(list(page)).toBeVisible();
    await middle(page).evaluate((el) => (el.scrollTop = 1500));
    const cards = list(page).getByRole('option');
    await cards.nth(12).scrollIntoViewIfNeeded();
    const at = await scrolled(page);
    await cards.nth(12).click();
    expect(at).toBeGreaterThan(300);
    const address = await here(page);
    expect(address).toContain('sel=');

    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await page.getByRole('button', { name: 'Back to Full queue' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Full queue' })).toBeVisible();
    expect(await here(page)).toBe(address);

    if (modeOf(page) === 'narrow') {
      // On a phone the selected PR is its own page; closing it returns to the list where it was left.
      await expect(page.locator('.queue-detail__title')).toBeVisible();
      await page.getByRole('button', { name: 'Back to the queue' }).click();
    }
    await expect(list(page)).toBeVisible();
    // The rows arrive from the service after the screen shows: the position is given back once the list is tall enough.
    await expect.poll(() => scrolled(page)).toBeGreaterThan(at - 3);
    expect(Math.abs((await scrolled(page)) - at)).toBeLessThanOrEqual(3);
    if (modeOf(page) !== 'narrow') await expect(list(page).getByRole('option', { selected: true })).toHaveCount(1);
  });
});
