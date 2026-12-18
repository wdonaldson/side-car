import { shot as takeShot } from '../support/shots.js';
import { expectAccessible, expectNoAxeViolations } from '../support/a11y.js';
import { expect, test, type Page } from '@playwright/test';
import { modeOf, noSidewaysScroll, token } from './helpers.js';

// The app shell (F18, epic #123): navigation, addresses, Back and Forward, keyboard basics, About. The F18 spec is not
// pulled yet, so the AC ids are in the titles and not as @AC tags (check:ac would refuse a tag with no spec behind it);
// they become tags when the spec lands. Evidence screenshots are taken with PRDASH_EVIDENCE=1.
test.use({ reducedMotion: 'reduce' });

const SCREENS = ['focus', 'queue', 'history', 'health', 'settings', 'about'] as const;
const HEADING: Record<(typeof SCREENS)[number], string> = { focus: 'Focus', queue: 'Full queue', history: 'History', health: 'Team health', settings: 'Settings', about: 'About PR Review Dash' };

const open = async (page: Page, hash = '') => {
  await page.goto(`/?token=${token}${hash}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
};
const main = (page: Page) => page.getByRole('navigation', { name: 'Main' });
// A menu is a popover on a tablet and desktop and a sheet of buttons on a phone.
const menuItem = (page: Page, menu: string, name: string) =>
  modeOf(page) === 'narrow' ? page.getByRole('dialog', { name: menu }).getByRole('button', { name, exact: true }) : page.getByRole('menuitem', { name, exact: true });
const here = (page: Page) => page.evaluate(() => window.location.hash);

// The data folder is this machine's own path; the picture shows the default instead.
const hidePath = async (page: Page) => {
  await page.evaluate(() => document.querySelectorAll('.app-path').forEach((el) => (el.textContent = '~/.review-queue')));
};
const shot = (page: Page, testInfo: { project: { name: string }; title: string }, name: string) => takeShot(page, testInfo, '', name, { prepare: hidePath });

test.describe('app shell: navigation and addresses', () => {
  test('@AC-F18-4.1 the top navigation, search, theme, About and Settings are there and reachable at this width', async ({ page }, testInfo) => {
    await open(page);
    for (const name of ['Focus', 'Full queue', 'Team health']) await expect(main(page).getByRole('link', { name })).toBeVisible();
    await expect(page.getByRole('searchbox', { name: 'Search pull requests' })).toBeVisible();
    for (const name of [/^Theme/, 'About', 'Settings']) await expect(page.getByRole('button', { name, exact: typeof name === 'string' })).toBeVisible();
    // The phone has its navigation at the bottom; the others at the top.
    const nav = await main(page).boundingBox();
    const viewport = page.viewportSize() as { height: number };
    if (modeOf(page) === 'narrow') expect((nav?.y ?? 0) + (nav?.height ?? 0)).toBeGreaterThan(viewport.height - 4);
    else expect(nav?.y).toBeLessThan(80);
    await shot(page, testInfo, 'shell-focus');
  });

  test('@AC-F18-4.1 a reload and a copied link open the same place, parameters included', async ({ page }) => {
    await open(page, '#tab=queue&q=billing');
    await expect(page.getByRole('heading', { level: 1, name: 'Full queue' })).toBeVisible();
    await expect(page.getByRole('searchbox')).toHaveValue('billing');
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Full queue' })).toBeVisible();
    expect(await here(page)).toBe('#tab=queue&q=billing');
    await expect(page.getByRole('searchbox')).toHaveValue('billing');
    await open(page, '#tab=settings&scope=global&stab=agent');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    expect(await here(page)).toBe('#tab=settings&scope=global&stab=agent');
  });

  test('@AC-F18-4.2 browser Back and Forward walk the navigations without leaving the app', async ({ page }) => {
    await open(page);
    await main(page).getByRole('link', { name: 'Full queue' }).click();
    await main(page).getByRole('link', { name: 'Team health' }).click();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    expect(await here(page)).toBe('#tab=settings');
    for (const expected of ['#tab=health', '#tab=queue', '#tab=focus']) {
      await page.goBack();
      await expect.poll(() => here(page)).toBe(expected);
    }
    await expect(page.getByRole('heading', { level: 1, name: 'Focus' })).toBeVisible();
    await page.goForward();
    await expect(page.getByRole('heading', { level: 1, name: 'Full queue' })).toBeVisible();
    expect(page.url()).toContain('127.0.0.1');
  });

  test('@AC-F18-1.1 Back and Esc from Settings, About and Team health return to the same tab, search and scroll', async ({ page }, testInfo) => {
    await open(page, '#tab=queue&q=billing');
    const scroller = page.getByRole('main');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Back to Full queue' })).toBeVisible();
    await shot(page, testInfo, 'shell-settings-back');
    await page.getByRole('button', { name: 'Back to Full queue' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Full queue' })).toBeVisible();
    expect(await here(page)).toBe('#tab=queue&q=billing');
    await expect(page.getByRole('searchbox')).toHaveValue('billing');

    await page.getByRole('button', { name: 'About', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Back to Full queue' })).toBeVisible();
    // The page behind "Esc": no field has focus, so Esc goes back.
    await page.getByRole('heading', { level: 1 }).focus();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('heading', { level: 1, name: 'Full queue' })).toBeVisible();
    expect(await here(page)).toBe('#tab=queue&q=billing');

    // Scroll: About is taller than a phone, so the position left must come back.
    await page.getByRole('button', { name: 'About', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'This install' })).toBeVisible();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.goBack();
    await expect(page.getByRole('heading', { level: 1, name: 'About PR Review Dash' })).toBeVisible();
    await scroller.evaluate((el) => (el.scrollTop = 150));
    const left = await scroller.evaluate((el) => el.scrollTop);
    await page.waitForTimeout(250); // the position is saved shortly after the scroll stops
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: /^Back to About/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'About PR Review Dash' })).toBeVisible();
    // About fills in its details after it shows, and the position is given back once the page is tall enough: wait for it.
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(left);
    if (modeOf(page) === 'narrow') expect(left).toBeGreaterThan(0);
  });

  test('@AC-F18-5.3 resizing reflows without a reload and keeps the place', async ({ page }) => {
    await open(page, '#tab=queue&q=billing');
    for (const [w, h] of [[1440, 900], [768, 1024], [390, 844], [1280, 800]] as const) {
      await page.setViewportSize({ width: w, height: h });
      // The layout follows the width a moment after the resize (WebKit reports it late); measure once it has: the panes
      // are in the mode this width means, not the one before.
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(w);
      await expect(page.locator('.split-view').first()).toHaveAttribute('data-mode', modeOf(page));
      await expect(page.getByRole('heading', { level: 1, name: 'Full queue' })).toBeVisible();
      expect(await here(page)).toBe('#tab=queue&q=billing');
      await expect(page.getByRole('searchbox')).toHaveValue('billing');
      await expect(main(page)).toBeVisible();
      await noSidewaysScroll(page);
    }
  });

  test('@AC-F18-3.2 nothing overlaps or scrolls sideways at 1920, 1440, 1024, 768, 390 and 360, and every action is reachable', async ({ page }) => {
    await open(page);
    for (const w of [1920, 1440, 1024, 768, 390, 360]) {
      await page.setViewportSize({ width: w, height: 900 });
      for (const screen of SCREENS) {
        await page.evaluate((s) => (window.location.hash = `#tab=${s}`), screen);
        await expect(page.getByRole('heading', { level: 1, name: HEADING[screen] })).toBeVisible();
        await noSidewaysScroll(page);
        const boxes = await page.evaluate(() =>
          Array.from(document.querySelectorAll<HTMLElement>('.app-top a, .app-top button, .app-top input, .app-bottom a'))
            .filter((el) => el.offsetParent !== null)
            .map((el) => {
              const b = el.getBoundingClientRect();
              return { name: (el.getAttribute('aria-label') ?? el.textContent ?? el.tagName).trim(), x: b.left, right: b.right, y: b.top, bottom: b.bottom, w: b.width, h: b.height };
            }),
        );
        for (const b of boxes) {
          expect(b.x, `${b.name} at ${w}`).toBeGreaterThanOrEqual(0);
          expect(b.right, `${b.name} at ${w}`).toBeLessThanOrEqual(w + 0.5);
          expect(b.h, `${b.name} at ${w}`).toBeGreaterThanOrEqual(43.5);
        }
        // No two controls of the bar sit on top of each other.
        for (let i = 0; i < boxes.length; i += 1) {
          for (let j = i + 1; j < boxes.length; j += 1) {
            const a = boxes[i] as (typeof boxes)[number];
            const c = boxes[j] as (typeof boxes)[number];
            const overlap = a.x < c.right - 1 && c.x < a.right - 1 && a.y < c.bottom - 1 && c.y < a.bottom - 1;
            expect(overlap, `${a.name} overlaps ${c.name} at ${w}`).toBe(false);
          }
        }
      }
    }
  });
});

test.describe('app shell: keyboard', () => {
  test('@AC-F18-2.1 Enter on a focused button or link activates it and no global shortcut fires', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Open Full queue' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: 'Full queue' })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await main(page).getByRole('link', { name: 'History' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible();
  });

  test('Tab reaches every control in reading order and each shows a focus ring, in every browser @AC-F18-2.3 @AC-F18-7.1', async ({ page }) => {
    await open(page);
    const seen: string[] = [];
    for (let i = 0; i < 11; i += 1) {
      await page.keyboard.press('Tab');
      const info = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement;
        const style = getComputedStyle(el);
        return { name: (el.getAttribute('aria-label') ?? el.textContent ?? el.tagName).trim(), ring: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2 };
      });
      expect(info.ring, `${info.name} shows a focus ring`).toBe(true);
      seen.push(info.name);
    }
    for (const name of ['Focus', 'Full queue', 'History', 'Team health', 'About', 'Settings', 'Open Full queue']) expect(seen.some((s) => s.startsWith(name)), name).toBe(true);
    // Reading order is the visual order: the main places come before the tools at the top; on a phone they close the page.
    const at = (name: string) => seen.findIndex((s) => s === name);
    if (modeOf(page) === 'narrow') expect(at('Focus')).toBeGreaterThan(at('Open Full queue'));
    else expect(at('Focus')).toBeLessThan(at('Settings'));
  });

  test('/ focuses the search, ? opens the keys list, Esc closes it and returns focus', async ({ page }, testInfo) => {
    await open(page);
    await page.getByRole('heading', { level: 1 }).focus();
    await page.keyboard.press('/');
    await expect(page.getByRole('searchbox')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('searchbox')).not.toBeFocused();
    await page.getByRole('heading', { level: 1 }).focus();
    await page.keyboard.press('?');
    const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(dialog).toBeVisible();
    await shot(page, testInfo, 'shell-keys');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  });

  test('the ? list and the footer hints come from one table, and phones show no hints @AC-F18-2.1', async ({ page }) => {
    await open(page);
    const hints = page.getByRole('contentinfo', { name: 'Keyboard hints' });
    if (modeOf(page) === 'narrow') {
      await expect(hints).toHaveCount(0);
    } else {
      await expect(hints).toBeVisible();
      await expect(hints).toContainText('Search the queue');
      await expect(hints).toContainText('Show this list');
      await noSidewaysScroll(page);
    }
    await page.getByRole('heading', { level: 1 }).focus();
    await page.keyboard.press('?');
    const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    for (const label of ['Search the queue', 'Show this list', 'Activate the focused button or link']) await expect(dialog).toContainText(label);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  test('the theme menu changes the theme and the choice survives a reload', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: /^Theme/ }).click();
    await menuItem(page, 'Theme', 'Dark').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.getByRole('button', { name: 'Theme: Dark' }).click();
    await menuItem(page, 'Theme', 'System').click();
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.+/);
  });
});

test.describe('app shell: empty states and About', () => {
  test('@AC-F18-3.4 an empty view names what it is and offers a way out', async ({ page }) => {
    // Nothing is connected: the service answers with an empty queue (the Full queue screen, not the shell's own).
    await page.route('**/api/v1/queue?*', (route) => route.fulfill({ json: { view: 'mine', items: [], total: 0, views: [], all: 0, hiddenDrafts: 0 } }));
    await page.route('**/api/v1/data-state', (route) => route.fulfill({ json: { phase: 'no-source', sources: [], openPrs: null } }));
    await open(page, '#tab=queue');
    await expect(page.getByText('No source yet')).toBeVisible();
    await page.getByRole('button', { name: 'Open Settings, Sources' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  });

  test('@AC-F18-6.1 About says the app is a helper tool and the platforms are the systems of record, from the menu and from Settings', async ({ page }, testInfo) => {
    await open(page);
    await page.getByRole('button', { name: 'About', exact: true }).click();
    const what = page.getByRole('article');
    await expect(what).toContainText('PR Review Dash is a helper tool. Your repositories and the platforms that host them, GitHub and Azure DevOps, are the systems of record.');
    await expect(what).toContainText('does not replace them');
    await expect(what).toContainText('harness for the load that comes from working across many systems');
    await expect(what).toContainText('under your own account, only when you click');
    await expect(what).toContainText('Local data is a working copy.');
    await expect(what).toContainText('The platform decides.');
    // The statement is the first thing on the screen after the heading.
    const first = await page.evaluate(() => document.querySelector('.app-about')?.firstElementChild?.tagName);
    expect(first).toBe('ARTICLE');
    await shot(page, testInfo, 'shell-about');
    await page.getByRole('button', { name: 'Back to Focus' }).click();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: 'About this tool' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'About PR Review Dash' })).toBeVisible();
  });

  test('@AC-F18-6.2 About lists the version and data folder from the service, the sources and engines, the licence and the README and onboarding links', async ({ page }) => {
    await open(page, '#tab=about');
    const info = (await (await page.request.get('/api/v1/version')).json()) as { version: string; dataDir: string; licence: string };
    const install = page.getByRole('region', { name: 'This install' });
    await expect(install).toContainText(info.version);
    await expect(install.getByText(info.dataDir, { exact: true })).toBeVisible();
    await expect(install).toContainText(info.licence);
    await expect(page.getByRole('region', { name: 'Connected sources' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Review engines' })).toBeVisible();
    await expect(page.getByRole('link', { name: /README/ })).toHaveAttribute('href', /README\.md$/);
    await expect(page.getByRole('link', { name: /Onboarding guide/ })).toHaveAttribute('href', /onboarding\.md$/);
    // No secret field, token or key on the screen.
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    await noSidewaysScroll(page);
  });

  test('@AC-F18-6.2 About says what failed when the service does not answer, and tries again', async ({ page }) => {
    let calls = 0;
    await page.route('**/api/v1/version', (route) => {
      calls += 1;
      return calls === 1 ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'unavailable' }) }) : route.continue();
    });
    await open(page, '#tab=about');
    await expect(page.getByRole('alert')).toContainText('Could not read this install');
    await expect(page.getByText('helper tool')).toBeVisible();
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('region', { name: 'This install' })).toBeVisible();
  });
});

test.describe('app shell: accessibility @AC-F18-3.1', () => {
  for (const theme of ['light', 'dark'] as const) {
    for (const screen of SCREENS) {
      test(`no axe violations on ${screen}, ${theme}`, async ({ page }) => {
        await page.addInitScript((t) => window.localStorage.setItem('prdash.theme', t), theme);
        await open(page, `#tab=${screen}`);
        if (screen === 'about') await expect(page.getByRole('region', { name: 'This install' })).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await expectAccessible(page, `${screen}, ${theme}`);
      });
    }
  }

  test('the keys list and the theme menu pass axe while open', async ({ page }) => {
    await open(page);
    await page.getByRole('heading', { level: 1 }).focus();
    await page.keyboard.press('?');
    await expect(page.getByRole('dialog')).toBeVisible();
    await expectAccessible(page, 'keys list', { within: '[role="dialog"]' });
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^Theme/ }).click();
    await expect(menuItem(page, 'Theme', 'Dark')).toBeVisible();
    await expectNoAxeViolations(page, 'theme menu');
  });
});
