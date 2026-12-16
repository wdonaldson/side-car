import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { modeOf, noSidewaysScroll, open, shot } from './helpers.js';

// Buttons, tags, tooltips and the icon set (#148), rendered by the dev harness at /__dev/primitives/?view=components.
test.use({ reducedMotion: 'reduce' });

const GALLERY = '&view=components';
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test.describe('buttons, tags, tooltips, icons, switches, menus and error states @AC-F00-8.6', () => {
  for (const theme of ['light', 'dark']) {
    test(`fit the viewport, ${theme}`, async ({ page }, testInfo) => {
      await open(page, `${GALLERY}&theme=${theme}`);
      await noSidewaysScroll(page);
      await shot(page, testInfo, theme === 'dark' ? 'components-dark' : 'components');
    });

    test(`no axe violations, ${theme}`, async ({ page }) => {
      await open(page, `${GALLERY}&theme=${theme}`);
      const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
    });
  }

  test('no sideways scroll in a right-to-left page', async ({ page }) => {
    await open(page, `${GALLERY}&dir=rtl`);
    await noSidewaysScroll(page);
  });

  test('every button is at least 44 px, and tappable tags are on touch layouts', async ({ page }) => {
    await open(page, GALLERY);
    const small = await page.evaluate(() => {
      const touch = window.innerWidth < 1280;
      return Array.from(document.querySelectorAll<HTMLElement>('button, [tabindex="0"]'))
        .filter((el) => touch || el.tagName === 'BUTTON')
        .map((el) => ({ name: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30), box: el.getBoundingClientRect() }))
        .filter(({ box }) => box.height < 43.5 || box.width < 43.5)
        .map(({ name, box }) => `${name}: ${Math.round(box.width)}x${Math.round(box.height)}`);
    });
    expect(small).toEqual([]);
  });

  test('the loading button is busy and ignores a click; the disabled one is disabled', async ({ page }) => {
    await open(page, GALLERY);
    await expect(page.getByRole('button', { name: 'Posting' })).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByRole('button', { name: 'Disabled' })).toBeDisabled();
  });

  test('a tooltip shows on keyboard focus, stays inside the viewport and closes with Esc', async ({ page }) => {
    await open(page, GALLERY);
    await page.getByRole('button', { name: 'Search' }).focus();
    const tip = page.getByRole('tooltip');
    await expect(tip).toHaveText('Search');
    await expect(page.getByRole('button', { name: 'Search' })).toHaveAccessibleDescription('Search');
    const box = await tip.boundingBox();
    const viewport = page.viewportSize() as { width: number };
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport.width);
    await page.keyboard.press('Escape');
    await expect(tip).toBeHidden();
  });

  test('a tag with a tooltip is reachable by keyboard', async ({ page }) => {
    await open(page, GALLERY);
    await page.getByText('Raised by AI').locator('..').focus();
    const tip = page.getByRole('tooltip');
    await expect(tip).toContainText('Raised to the top of your queue');
    const box = await tip.boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual((page.viewportSize() as { width: number }).width);
    await expect(tip).toBeVisible();
  });

  test('on touch layouts a tap opens the tag tooltip as a popover and a tap elsewhere closes it', async ({ page }) => {
    test.skip(modeOf(page) === 'wide', 'desktop uses hover and focus');
    await open(page, GALLERY);
    await page.getByText('Raised by AI').locator('..').tap();
    await expect(page.getByRole('tooltip')).toBeVisible();
    await page.getByRole('heading', { name: 'Icons' }).tap();
    await expect(page.getByRole('tooltip')).toBeHidden();
  });

  test('hover opens a tooltip on desktop', async ({ page }) => {
    test.skip(modeOf(page) !== 'wide', 'hover is a desktop pointer');
    await open(page, GALLERY);
    await page.getByRole('button', { name: 'Search' }).hover();
    await expect(page.getByRole('tooltip')).toHaveText('Search');
  });

  test('the icon legend lists every icon', async ({ page }) => {
    await open(page, GALLERY);
    expect(await page.locator('.gallery-icons li').count()).toBeGreaterThanOrEqual(19);
  });

  test('a switch toggles with the mouse and the keyboard', async ({ page }) => {
    await open(page, GALLERY);
    const sw = page.getByRole('switch', { name: 'Review my PRs automatically' });
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    await sw.click();
    await expect(sw).toHaveAttribute('aria-checked', 'true');
    await sw.focus();
    await page.keyboard.press('Space');
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByRole('switch', { name: 'Notify about new PRs' })).toBeDisabled();
  });

  test('the actions menu opens, moves with the arrow keys and returns focus on Esc', async ({ page }) => {
    await open(page, GALLERY);
    const trigger = page.getByRole('button', { name: 'Actions', exact: true });
    await trigger.click();
    const narrow = modeOf(page) === 'narrow';
    const items = page.getByRole(narrow ? 'button' : 'menuitem').filter({ hasText: /Snooze|Open in GitHub|Merge when ready|Remove from my queue/ });
    await expect(items).toHaveCount(4);
    for (const row of await items.all()) {
      const box = await row.boundingBox();
      if (narrow || modeOf(page) === 'medium') expect(box?.height).toBeGreaterThanOrEqual(43.5);
    }
    if (!narrow) {
      await expect(items.first()).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(items.nth(1)).toBeFocused();
      await page.keyboard.press('End');
      await expect(items.nth(3)).toBeFocused();
    }
    await page.keyboard.press('Escape');
    await expect(items.first()).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('choosing a menu item closes the menu', async ({ page }) => {
    await open(page, GALLERY);
    await page.getByRole('button', { name: 'Actions', exact: true }).click();
    await page.getByText('Open in GitHub').click();
    await expect(page.getByText('Open in GitHub')).toBeHidden();
  });

  test('a menu and a popover stay inside the viewport and pass axe while open', async ({ page }, testInfo) => {
    await open(page, GALLERY);
    await page.getByRole('button', { name: 'Filters' }).click();
    const panel = page.getByRole('dialog', { name: 'Filters' });
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    const vp = page.viewportSize() as { width: number; height: number };
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(vp.width);
    const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
    await shot(page, testInfo, 'popover-open');
  });

  test('error states announce themselves and their action is at least 44 px', async ({ page }) => {
    await open(page, GALLERY);
    const alerts = page.getByRole('alert');
    await expect(alerts).toHaveCount(2);
    await expect(alerts.first()).toContainText('Could not load pull requests');
    const retry = await page.getByRole('button', { name: 'Retry' }).boundingBox();
    expect(retry?.height).toBeGreaterThanOrEqual(43.5);
  });
});
