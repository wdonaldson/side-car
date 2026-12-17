import { expect, test, type Page } from '@playwright/test';
import { HAS_BACK, MAIN_TABS, TABS, TAB_LABEL } from '../../web/src/shell/app/routes.js';
import { expectNoAxeViolations, keyboardProblems, labelProblems } from '../support/a11y.js';
import { noSidewaysScroll, token } from './helpers.js';

// A shell-level run over the route table (F18 T012): every place the shell knows (`TABS`, read from the route table
// itself, not listed here), in both themes, at the six widths. axe (WCAG 2.2 AA, including colour contrast) must pass and
// the page must not scroll sideways, so a place added to the table without care is caught. The widths are set in the test,
// so one project runs it.
// No animation, so measured boxes are the settled ones (a drawer sliding in is not a page that overflows).
test.use({ reducedMotion: 'reduce' });

const WIDTHS = [
  [1920, 1080],
  [1440, 900],
  [1024, 768],
  [768, 1024],
  [390, 844],
  [360, 740],
] as const;

const arrive = async (page: Page, tab: string, theme: 'light' | 'dark') => {
  await page.addInitScript((t) => window.localStorage.setItem('prdash.theme', t), theme);
  await page.goto(`/?token=${token}#tab=${tab}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  // About and History load details; the check runs on the settled page.
  if (tab === 'about') await expect(page.getByRole('region', { name: 'This install' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
};

test.describe('route table @AC-F18-3.1 @AC-F18-3.2', () => {
  test.beforeEach(() => {
    test.skip(!test.info().project.name.startsWith('shell-desktop'), 'sets its own widths: one project runs it');
  });

  test('the route table is the navigation: every place has a name, and the main tabs and the places with a Back are places', () => {
    expect(TABS.length).toBeGreaterThanOrEqual(6);
    for (const tab of TABS) expect(TAB_LABEL[tab], `a name for ${tab}`).not.toBe('');
    for (const tab of [...MAIN_TABS, ...HAS_BACK]) expect(TABS, `${tab} is a place`).toContain(tab);
  });

  test('[AC-F18-3.7] with reduced motion a drawer closes without animation, so nothing is measured mid-slide', async ({ page }) => {
    await arrive(page, 'history', 'light');
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(page.locator('.app-frame')).toHaveAttribute('data-mode', 'medium');
    const motion = await page.evaluate(() => {
      const drawer = document.querySelector('.split-right[data-open="false"]');
      if (drawer === null) return null;
      const s = getComputedStyle(drawer);
      return { duration: s.transitionDuration, delay: s.transitionDelay };
    });
    expect(motion).not.toBeNull();
    expect(motion?.duration.split(',').every((d) => parseFloat(d) === 0)).toBe(true);
    expect(motion?.delay.split(',').every((d) => parseFloat(d) === 0)).toBe(true);
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const tab of TABS) {
      test(`${tab}, ${theme}: axe passes and nothing scrolls sideways at every width`, async ({ page }) => {
        await arrive(page, tab, theme);
        for (const [width, height] of WIDTHS) {
          await page.setViewportSize({ width, height });
          // The layout follows the window a frame later: measure once it has taken the mode of this width.
          await expect(page.locator('.app-frame')).toHaveAttribute('data-mode', width >= 1280 ? 'wide' : width >= 768 ? 'medium' : 'narrow');
          await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
          await noSidewaysScroll(page);
          await expectNoAxeViolations(page, `${tab}, ${theme}, ${String(width)} px`);
        }
      });
    }
  }

  // Every action a mouse can take is reachable by Tab, in reading order, none traps focus, and every control has a name
  // (semantic controls only: a clickable span is reported). One theme: the markup does not change with it.
  for (const tab of TABS) {
    test(`${tab}: Tab reaches every control and every control has a name, at phone, tablet and desktop widths @AC-F18-2.3`, async ({ page }) => {
      await arrive(page, tab, 'light');
      for (const [width, height] of [[1440, 900], [768, 1024], [390, 844]] as const) {
        await page.setViewportSize({ width, height });
        await expect(page.locator('.app-frame')).toHaveAttribute('data-mode', width >= 1280 ? 'wide' : width >= 768 ? 'medium' : 'narrow');
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        expect(await labelProblems(page), `${tab}, ${String(width)} px: accessible names`).toEqual([]);
        expect(await keyboardProblems(page), `${tab}, ${String(width)} px: keyboard`).toEqual([]);
      }
    });
  }
});
