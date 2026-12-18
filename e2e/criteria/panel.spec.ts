import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { shot } from '../support/shots.js';

// @AC-F17-1.1 (F17 T019): Settings → Views and criteria against the real service and its built-in pack: the criteria by group with
// their state, version and where they come from, the four platform views locked and read only, and the floors. At phone, tablet and
// desktop (the section's projects). The service is shared by every test of the run; this one only reads.
test.use({ reducedMotion: 'reduce' });

const token = process.env.PRDASH_TOKEN ?? 'e2e-launch-token';

test.describe('Settings → Views and criteria', () => {
  test('@AC-F17-1.1 lists the built-in criteria by group, the platform views locked, and the floors', async ({ page }, testInfo) => {
    await page.goto(`/?token=${token}#tab=settings`);
    await expect(page.getByRole('heading', { level: 2, name: 'Views and criteria' })).toBeVisible();
    const github = page.getByRole('listitem', { name: 'GitHub', exact: true });
    await expect(github).toContainText('Locked, read only');
    await expect(github).toContainText('Built in');
    const mine = page.getByRole('listitem', { name: 'Waiting on me', exact: true });
    await expect(mine).toContainText(/Version \d+, Built in/);
    await expect(mine).not.toContainText('Locked, read only');
    const floors = page.getByRole('list', { name: 'Floors' });
    await expect(floors.getByRole('listitem').first()).toContainText('Locked, read only');
    expect(await floors.getByRole('listitem').count()).toBeGreaterThan(0);
    await shot(page, testInfo, 'AC-F17-1.1', 'criteria-panel');
  });

  test('@AC-F17-1.1 fits the width, with no sideways scroll, and passes the accessibility check', async ({ page }) => {
    await page.goto(`/?token=${token}#tab=settings`);
    await expect(page.getByRole('heading', { level: 2, name: 'Views and criteria' })).toBeVisible();
    await expect(page.getByRole('listitem', { name: 'GitHub', exact: true })).toBeVisible();
    const overflow = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      panel: Math.max(0, ...Array.from(document.querySelectorAll<HTMLElement>('.criteria-panel')).map((el) => el.scrollWidth - el.clientWidth)),
    }));
    expect(overflow.page).toBeLessThanOrEqual(0);
    expect(overflow.panel).toBeLessThanOrEqual(0);
    const results = await new AxeBuilder({ page }).include('.criteria-panel').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(results.violations).toEqual([]);
  });
});
