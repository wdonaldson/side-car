import { mkdirSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';

export const token = process.env.PRDASH_TOKEN ?? 'e2e-launch-token';
export const EVIDENCE = process.env.PRDASH_EVIDENCE === undefined ? undefined : 'docs/evidence/148';

export const open = async (page: Page, query = '') => {
  await page.goto(`/__dev/primitives/?token=${token}${query}`);
  if (query.includes('view=components')) await expect(page.getByRole('heading', { name: 'Buttons', exact: true })).toBeVisible();
  else await expect(page.getByRole('listbox', { name: 'Pull requests' }).or(page.getByRole('status')).first()).toBeVisible();
};

export const modeOf = (page: Page): 'narrow' | 'medium' | 'wide' => {
  const w = page.viewportSize()?.width ?? 0;
  return w >= 1280 ? 'wide' : w >= 768 ? 'medium' : 'narrow';
};

// The page itself, and every scroll container the primitives make, must not scroll sideways; and no visible
// pane may stick out of the viewport (a closed drawer is hidden, so it does not count).
export const noSidewaysScroll = async (page: Page) => {
  const overflow = await page.evaluate(() => {
    const doc = document.documentElement;
    const visible = (el: HTMLElement) => el.offsetParent !== null && getComputedStyle(el).visibility !== 'hidden';
    const panes = Array.from(document.querySelectorAll<HTMLElement>('.app-main, .split-pane, .sheet-body')).filter(visible);
    return {
      page: doc.scrollWidth - doc.clientWidth,
      inner: Math.max(0, ...panes.map((el) => el.scrollWidth - el.clientWidth)),
      outside: Math.max(0, ...panes.map((el) => Math.max(el.getBoundingClientRect().right - window.innerWidth, -el.getBoundingClientRect().left))),
    };
  });
  expect(overflow.page).toBeLessThanOrEqual(0);
  expect(overflow.inner).toBeLessThanOrEqual(0);
  expect(overflow.outside).toBeLessThanOrEqual(0.5);
};

export const width = async (page: Page, name: string) => (await page.getByRole('region', { name }).or(page.getByRole('complementary', { name })).first().boundingBox())?.width ?? 0;

export const shot = async (page: Page, testInfo: { project: { name: string } }, name: string) => {
  if (EVIDENCE === undefined) return;
  mkdirSync(EVIDENCE, { recursive: true });
  const viewport = testInfo.project.name.replace('shell-', '');
  await page.screenshot({ path: `${EVIDENCE}/${name}-${viewport}.jpg`, type: 'jpeg', quality: 55 });
};

