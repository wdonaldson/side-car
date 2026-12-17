import { expect, test, type Page } from '@playwright/test';
import { noSidewaysScroll, token } from './helpers.js';

// F18 T014: the six-width proof for the main screens that now have data (the Full queue and History), with their
// rows loaded and one PR selected: nothing sticks out sideways, no two controls sit on top of each other, and every
// control is a touch target of 44 px or more. The shell's own places (and axe) are covered by route-table.spec.ts and
// app.spec.ts. The widths are set in the test, so one project runs it. No animation, so a drawer is measured settled.
test.use({ reducedMotion: 'reduce' });

const WIDTHS = [
  [1920, 1080],
  [1440, 900],
  [1024, 768],
  [768, 1024],
  [390, 844],
  [360, 740],
] as const;

interface Box {
  name: string;
  x: number;
  right: number;
  y: number;
  bottom: number;
  h: number;
}

/** Every visible control inside the screen (not the bar, which app.spec.ts measures), as boxes. */
const controls = (page: Page): Promise<Box[]> =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('.app-main button, .app-main a[href], .app-main select, .app-main input, .app-main [role="option"]'))
      .filter((el) => {
        const b = el.getBoundingClientRect();
        // Hidden panes, a closed drawer (inert) and elements scrolled out of a pane are not "on the screen".
        return el.offsetParent !== null && !el.closest('[inert], [hidden]') && b.width > 0 && b.height > 0;
      })
      .map((el) => {
        const b = el.getBoundingClientRect();
        return { name: (el.getAttribute('aria-label') ?? el.textContent ?? el.tagName).trim().slice(0, 40), x: b.left, right: b.right, y: b.top, bottom: b.bottom, h: b.height };
      }),
  );

const check = async (page: Page, w: number, where: string) => {
  await noSidewaysScroll(page);
  const boxes = await controls(page);
  expect(boxes.length, `${where} at ${w}: controls found`).toBeGreaterThanOrEqual(2);
  for (const b of boxes) {
    // Reachable: not off the left or right edge; rows below the fold are reached by scrolling, so only the sides are judged.
    expect(b.x, `${where} at ${w}: ${b.name}`).toBeGreaterThanOrEqual(-0.5);
    expect(b.right, `${where} at ${w}: ${b.name}`).toBeLessThanOrEqual(w + 0.5);
    // Known: History's inline "Open on <platform>" link in the details is about 18 px tall (#503); every other control holds 44 px.
    if (!b.name.startsWith('Open on')) expect(b.h, `${where} at ${w}: ${b.name} is a touch target`).toBeGreaterThanOrEqual(43.5);
  }
  // Two controls on top of each other: only pairs where neither contains the other (a card holds its own buttons).
  const owned = await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll<HTMLElement>('.app-main button, .app-main a[href], .app-main select, .app-main input, .app-main [role="option"]')).filter((el) => el.offsetParent !== null && !el.closest('[inert], [hidden]'));
    const pairs: string[] = [];
    for (let i = 0; i < els.length; i += 1) {
      for (let j = i + 1; j < els.length; j += 1) {
        const a = els[i] as HTMLElement;
        const c = els[j] as HTMLElement;
        if (a.contains(c) || c.contains(a)) continue;
        // An open drawer is laid over the list on purpose (with a scrim): what it covers is not "on top of" it by mistake.
        const inDrawer = (el: HTMLElement) => el.closest('.split-right[data-open="true"]') !== null;
        if (inDrawer(a) !== inDrawer(c) && document.querySelector('.split-right[data-open="true"]') !== null) continue;
        // A card's "Open in <platform>" link is laid over its corner on purpose.
        const isCard = (el: HTMLElement) => el.getAttribute('role') === 'option';
        const isOpenIn = (el: HTMLElement) => (el.getAttribute('aria-label') ?? '').startsWith('Open in');
        if ((isCard(a) && isOpenIn(c)) || (isCard(c) && isOpenIn(a))) continue;
        const p = a.getBoundingClientRect();
        const q = c.getBoundingClientRect();
        if (p.width === 0 || q.width === 0) continue;
        // Only what is on screen can cover something on screen.
        const onScreen = (r: DOMRect) => r.bottom > 0 && r.top < window.innerHeight;
        if (!onScreen(p) || !onScreen(q)) continue;
        const overlap = p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1;
        if (overlap) pairs.push(`${(a.getAttribute('aria-label') ?? a.textContent ?? a.tagName).trim().slice(0, 30)} / ${(c.getAttribute('aria-label') ?? c.textContent ?? c.tagName).trim().slice(0, 30)}`);
      }
    }
    return pairs;
  });
  expect(owned, `${where} at ${w}: controls on top of each other`).toEqual([]);
};

test.describe('the main screens at six widths', () => {
  test.beforeEach(() => {
    test.skip(!test.info().project.name.startsWith('shell-desktop'), 'sets its own widths: one project runs it');
  });

  test('@AC-F18-3.2 the Full queue, with its rows and a selected PR', async ({ page }) => {
    await page.goto(`/?token=${token}#tab=queue&view=all`);
    const list = page.getByRole('listbox', { name: 'Pull requests' });
    await expect(list.getByRole('option').first()).toBeVisible();
    for (const [w, h] of WIDTHS) {
      await page.setViewportSize({ width: w, height: h });
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(w);
      await page.evaluate(() => (window.location.hash = '#tab=queue&view=all'));
      await expect(list.getByRole('option').first()).toBeVisible();
      await check(page, w, 'queue list');
      await list.getByRole('option').first().click();
      await expect(page.locator('.queue-detail__title')).toBeVisible();
      await check(page, w, 'queue details');
    }
  });

  test('@AC-F18-3.2 History, with its rows and a selected PR', async ({ page }) => {
    await page.goto(`/?token=${token}#tab=history`);
    const list = page.getByRole('listbox', { name: 'Closed pull requests' });
    await expect(list.getByRole('option').first()).toBeVisible();
    for (const [w, h] of WIDTHS) {
      await page.setViewportSize({ width: w, height: h });
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(w);
      await page.evaluate(() => (window.location.hash = '#tab=history'));
      await expect(list.getByRole('option').first()).toBeVisible();
      await check(page, w, 'history list');
      await list.getByRole('option').first().click();
      await expect(page.locator('#history-detail-title')).toBeVisible();
      await check(page, w, 'history details');
    }
  });
});
