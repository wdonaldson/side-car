import { shot as takeShot } from '../support/shots.js';
import { expect, type Page } from '@playwright/test';

export const token = process.env.PRDASH_TOKEN ?? 'e2e-launch-token';

export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

export const openSources = async (page: Page) => {
  await page.goto(`/?token=${token}#tab=settings`);
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Sources' })).toBeVisible();
};

/** The page and the panel must not scroll sideways at any of the three widths. */
export const noSidewaysScroll = async (page: Page) => {
  const overflow = await page.evaluate(() => ({ page: document.documentElement.scrollWidth - document.documentElement.clientWidth, panel: Math.max(0, ...Array.from(document.querySelectorAll<HTMLElement>('.sync-panel, .app-main')).map((el) => el.scrollWidth - el.clientWidth)) }));
  expect(overflow.page).toBeLessThanOrEqual(0);
  expect(overflow.panel).toBeLessThanOrEqual(0);
};

/** Every visible button and field of the panel is at least 44 px tall (constitution XII). */
export const touchTargets = async (page: Page) => {
  const small = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('.sync-panel button, .sync-panel input, .sync-panel select, .sync-panel summary'))
      .filter((el) => el.offsetParent !== null)
      .map((el) => ({ name: el.textContent?.trim() || el.getAttribute('aria-label') || el.tagName, height: el.getBoundingClientRect().height }))
      .filter((t) => t.height < 43.5),
  );
  expect(small).toEqual([]);
};

export const shot = (page: Page, testInfo: { project: { name: string }; title: string }, name: string) => takeShot(page, testInfo, '', name, { fullPage: true });
