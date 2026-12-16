import { mkdirSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const token = process.env.PRDASH_TOKEN ?? 'e2e-launch-token';
const EVIDENCE = process.env.PRDASH_EVIDENCE === undefined ? undefined : 'docs/evidence/148';

// The layout primitives (AppFrame, SplitView, Sheet, CardList) rendered with fixture data by the dev harness
// the built web serves at /__dev/primitives/. Proves AC-F00-8.6: fluid at phone (390), tablet (768) and
// desktop (1440), no sideways page scroll, dividers, focus-trapped sheet, 44 px targets, no axe violations.
const open = async (page: Page, query = '') => {
  await page.goto(`/__dev/primitives/?token=${token}${query}`);
  await expect(page.getByRole('listbox', { name: 'Pull requests' }).or(page.getByRole('status')).first()).toBeVisible();
};

const modeOf = (page: Page): 'narrow' | 'medium' | 'wide' => {
  const w = page.viewportSize()?.width ?? 0;
  return w >= 1280 ? 'wide' : w >= 768 ? 'medium' : 'narrow';
};

// The page itself, and every scroll container the primitives make, must not scroll sideways; and no visible
// pane may stick out of the viewport (a closed drawer is hidden, so it does not count).
const noSidewaysScroll = async (page: Page) => {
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

const width = async (page: Page, name: string) => (await page.getByRole('region', { name }).or(page.getByRole('complementary', { name })).first().boundingBox())?.width ?? 0;

const shot = async (page: Page, testInfo: { project: { name: string } }, name: string) => {
  if (EVIDENCE === undefined) return;
  mkdirSync(EVIDENCE, { recursive: true });
  const viewport = testInfo.project.name.replace('shell-', '');
  await page.screenshot({ path: `${EVIDENCE}/${name}-${viewport}.jpg`, type: 'jpeg', quality: 55 });
};

// No animation, so measured boxes are the settled ones.
test.use({ reducedMotion: 'reduce' });

test.describe('layout primitives fit every viewport @AC-F00-8.6', () => {
  for (const cards of ['', 'many', 'long', 'empty', 'loading']) {
    for (const theme of ['light', 'dark']) {
      test(`no sideways scroll: cards=${cards || 'default'}, ${theme}`, async ({ page }) => {
        await open(page, `&theme=${theme}${cards === '' ? '' : `&cards=${cards}`}`);
        await noSidewaysScroll(page);
      });
    }
  }

  test('no sideways scroll in a right-to-left page', async ({ page }) => {
    await open(page, '&dir=rtl');
    await noSidewaysScroll(page);
  });

  test('renders the layout for the viewport', async ({ page }, testInfo) => {
    await open(page);
    const mode = modeOf(page);
    await expect(page.locator('.split-view')).toHaveAttribute('data-mode', mode);
    if (mode === 'narrow') {
      await expect(page.getByRole('region', { name: 'Pull requests' })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Views' })).toBeHidden();
      await expect(page.getByRole('complementary', { name: 'Actions' })).toBeHidden();
    } else {
      await expect(page.getByRole('region', { name: 'Views' })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Pull requests' })).toBeVisible();
    }
    if (mode === 'wide') await expect(page.getByRole('complementary', { name: 'Actions' })).toBeVisible();
    await shot(page, testInfo, 'queue');
  });

  test('dark theme', async ({ page }, testInfo) => {
    await open(page, '&theme=dark');
    await shot(page, testInfo, 'queue-dark');
  });

  test('cards keep long text inside the pane', async ({ page }, testInfo) => {
    await open(page, '&cards=long');
    await noSidewaysScroll(page);
    await shot(page, testInfo, 'long-text');
  });

  test('empty and loading states say so', async ({ page }) => {
    await open(page, '&cards=empty');
    await expect(page.getByText('No pull requests in Needs me')).toBeVisible();
    await open(page, '&cards=loading');
    await expect(page.getByRole('status', { name: '' }).first()).toHaveAttribute('aria-busy', 'true');
  });
});

test.describe('dividers @AC-F00-8.6', () => {
  test('wide shows two dividers, medium only the left one, phones none', async ({ page }) => {
    await open(page);
    const expected = { wide: 2, medium: 1, narrow: 0 }[modeOf(page)];
    await expect(page.getByRole('separator')).toHaveCount(expected);
  });

  test('drag resizes the pane, the middle pane keeps 360 px, the width survives a reload, double-click resets', async ({ page }) => {
    test.skip(modeOf(page) === 'narrow', 'phones have no dividers');
    await open(page);
    const handle = page.getByRole('separator', { name: 'Resize Views' });
    const before = await width(page, 'Views');
    const box = (await handle.boundingBox()) as { x: number; y: number; width: number; height: number };
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;

    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 60, y, { steps: 5 });
    await page.mouse.up();
    const after = await width(page, 'Views');
    expect(after).toBeGreaterThan(before + 40);
    await noSidewaysScroll(page);

    await page.reload();
    await expect(page.getByRole('listbox')).toBeVisible();
    expect(Math.abs((await width(page, 'Views')) - after)).toBeLessThan(2);

    // Drag as far as the pointer goes: the middle pane stops at 360 px.
    const box2 = (await page.getByRole('separator', { name: 'Resize Views' }).boundingBox()) as { x: number; y: number; width: number; height: number };
    await page.mouse.move(box2.x + box2.width / 2, box2.y + 50);
    await page.mouse.down();
    await page.mouse.move(page.viewportSize()?.width ?? 1000, box2.y + 50, { steps: 8 });
    await page.mouse.up();
    expect((await width(page, 'Pull requests')) + 0.5).toBeGreaterThanOrEqual(360);
    await noSidewaysScroll(page);

    await page.getByRole('separator', { name: 'Resize Views' }).dblclick();
    expect(Math.abs((await width(page, 'Views')) - before)).toBeLessThan(2);
  });

  test('arrow keys move a divider, Home resets it', async ({ page }) => {
    test.skip(modeOf(page) === 'narrow', 'phones have no dividers');
    await open(page);
    const before = await width(page, 'Views');
    const handle = page.getByRole('separator', { name: 'Resize Views' });
    await handle.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    expect(Math.abs((await width(page, 'Views')) - (before + 32))).toBeLessThan(2);
    await expect(handle).toHaveAttribute('aria-valuenow', String(Math.round(before + 32)));
    await page.keyboard.press('ArrowLeft');
    expect(Math.abs((await width(page, 'Views')) - (before + 16))).toBeLessThan(2);
    await page.keyboard.press('Home');
    expect(Math.abs((await width(page, 'Views')) - before)).toBeLessThan(2);
  });

  test('wide: the right divider resizes the actions pane', async ({ page }) => {
    test.skip(modeOf(page) !== 'wide', 'the right pane is a drawer below 1280');
    await open(page);
    const before = await width(page, 'Actions');
    const handle = page.getByRole('separator', { name: 'Resize Actions' });
    await handle.focus();
    await page.keyboard.press('ArrowLeft');
    expect(Math.abs((await width(page, 'Actions')) - (before + 16))).toBeLessThan(2);
  });

  test('dividers are at least 44 px wide where touch is expected', async ({ page }) => {
    test.skip(modeOf(page) !== 'medium', 'tablet layout');
    await open(page);
    const box = await page.getByRole('separator', { name: 'Resize Views' }).boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
  });
});

test.describe('panes by mode @AC-F00-8.6', () => {
  test('phone: push navigation shows one pane at a time', async ({ page }, testInfo) => {
    test.skip(modeOf(page) !== 'narrow', 'phone layout');
    await open(page);
    await page.getByRole('option').first().click();
    await expect(page.getByRole('complementary', { name: 'Actions' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Pull requests' })).toBeHidden();
    await noSidewaysScroll(page);
    await shot(page, testInfo, 'push-detail');
    await page.getByRole('button', { name: 'Back to the queue' }).click();
    await expect(page.getByRole('region', { name: 'Pull requests' })).toBeVisible();
    await page.getByRole('button', { name: /^Views:/ }).click();
    await expect(page.getByRole('region', { name: 'Views' })).toBeVisible();
  });

  test('tablet: the right pane is a drawer that closes with Esc and returns focus', async ({ page }, testInfo) => {
    test.skip(modeOf(page) !== 'medium', 'tablet layout');
    await open(page);
    const drawer = page.getByRole('complementary', { name: 'Actions' });
    await expect(drawer).toBeHidden();
    const opener = page.getByRole('button', { name: 'Actions' });
    await opener.click();
    await expect(drawer).toBeVisible();
    await expect(page.getByRole('button', { name: 'Close' }).first()).toBeFocused();
    await noSidewaysScroll(page);
    await shot(page, testInfo, 'drawer-open');
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(opener).toBeFocused();
  });
});

test.describe('sheet @AC-F00-8.6', () => {
  test('traps focus, closes on Esc and returns focus to the opener', async ({ page }, testInfo) => {
    await open(page);
    const opener = page.getByRole('button', { name: 'More', exact: true });
    await opener.focus();
    await opener.click();
    const dialog = page.getByRole('dialog', { name: 'More actions' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Assign reviewer' })).toBeFocused();
    await noSidewaysScroll(page);

    const box = await dialog.boundingBox();
    const viewport = page.viewportSize() as { width: number; height: number };
    expect(box?.x).toBeGreaterThanOrEqual(-0.5);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport.width + 0.5);
    if (modeOf(page) === 'narrow') {
      // A bottom sheet: full width, sitting on the bottom edge.
      expect(box?.width).toBeCloseTo(viewport.width, 0);
      expect((box?.y ?? 0) + (box?.height ?? 0)).toBeCloseTo(viewport.height, 0);
    } else {
      // A side panel on the end edge.
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeCloseTo(viewport.width, 0);
      expect(box?.height).toBeCloseTo(viewport.height, 0);
    }
    await shot(page, testInfo, 'sheet');

    // Tab through more stops than the sheet has: focus never leaves it.
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press('Tab');
      expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press('Shift+Tab');
      expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test('closes from the dimmed area', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(page.getByRole('dialog')).toBeHidden();
  });
});

test.describe('cards and keys @AC-F00-8.6', () => {
  test('j and k move the selection, Enter opens, one tab stop in the list', async ({ page }) => {
    await open(page);
    const options = page.getByRole('option');
    await expect(options.locator('xpath=self::*[@tabindex="0"]')).toHaveCount(1);
    await options.first().focus();
    await page.keyboard.press('j');
    await expect(options.nth(1)).toBeFocused();
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('k');
    await expect(options.nth(0)).toBeFocused();
    await page.keyboard.press('End');
    await expect(options.last()).toBeFocused();
  });
});

test.describe('touch targets @AC-F00-8.6', () => {
  test('every control is at least 44 px', async ({ page }) => {
    await open(page);
    const small = await page.evaluate(() => {
      const wide = window.innerWidth >= 1280;
      return Array.from(document.querySelectorAll<HTMLElement>('button, a[href], [role="option"], [role="separator"]'))
        .filter((el) => el.offsetParent !== null || getComputedStyle(el).position === 'fixed')
        .filter((el) => !(wide && el.getAttribute('role') === 'separator')) // pointer-only divider on desktop
        .map((el) => ({ name: el.textContent?.trim().slice(0, 30) ?? el.getAttribute('aria-label'), box: el.getBoundingClientRect() }))
        .filter(({ box }) => box.height < 43.5 || (box.width < 43.5 && box.width > 0))
        .map(({ name, box }) => `${name}: ${Math.round(box.width)}x${Math.round(box.height)}`);
    });
    expect(small).toEqual([]);
  });

  test('controls inside the sheet are at least 44 px', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'More', exact: true }).click();
    const small = await page.getByRole('dialog').locator('button').evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect()).filter((b) => b.height < 43.5 || b.width < 43.5).map((b) => `${Math.round(b.width)}x${Math.round(b.height)}`),
    );
    expect(small).toEqual([]);
  });
});

test.describe('accessibility (axe) @AC-F00-8.6', () => {
  for (const theme of ['light', 'dark']) {
    test(`queue, ${theme}`, async ({ page }) => {
      await open(page, `&theme=${theme}`);
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
    });

    test(`sheet open, ${theme}`, async ({ page }) => {
      await open(page, `&theme=${theme}`);
      await page.getByRole('button', { name: 'More', exact: true }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
    });
  }

  test('empty, loading and long-text states', async ({ page }) => {
    for (const cards of ['empty', 'loading', 'long', 'many']) {
      await open(page, `&cards=${cards}`);
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      expect(results.violations.map((v) => `${cards} ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
    }
  });

  test('tablet drawer open', async ({ page }) => {
    test.skip(modeOf(page) !== 'medium', 'tablet layout');
    await open(page);
    await page.getByRole('button', { name: 'Actions' }).click();
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
  });
});
