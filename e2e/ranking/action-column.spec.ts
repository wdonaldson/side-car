import { expect, test, type Page } from '@playwright/test';
import { axeViolations } from '../support/a11y.js';
import { shot } from '../support/shots.js';

// F05 T019 (AC-F05-1.1; SC-003, FR-012 to FR-014): the action column of a selected PR, on the dev fixture. Every control is there, disabled, with the one
// reason; a click or a key shows the reason and sends nothing; the keys it names are listed disabled in the footer and the `?` sheet; and it fits
// this width and passes axe in both themes. In v0.1 nothing in the column can write.
test.use({ reducedMotion: 'reduce' });

const token = process.env.PRDASH_TOKEN ?? 'e2e-launch-token';
const REASON = 'arrives with reviewing (v0.2)';
const LABELS = ['Review', 'Approve', 'Request changes', 'Merge when ready', 'Snooze'];
const mode = (page: Page): 'narrow' | 'medium' | 'wide' => {
  const w = page.viewportSize()?.width ?? 0;
  return w >= 1280 ? 'wide' : w >= 768 ? 'medium' : 'narrow';
};

/** Opens the queue with the PR of the first card selected, or the first card of an author kind (`human` or `agent`) when asked. */
async function select(page: Page, kind?: 'human' | 'agent') {
  await page.goto(`/?token=${token}#tab=queue&view=all`);
  await expect(page.getByRole('heading', { level: 1, name: 'Full queue' })).toBeVisible();
  const key = await page.evaluate(async (want) => {
    const all = (await (await fetch('/api/v1/queue?view=all&limit=500')).json()) as { items: { prKey: string; author: { kind: string; directedBy?: string; ownerUnknown?: boolean } }[] };
    return (all.items.find((i) => want === undefined || (want === 'human' ? i.author.kind === 'human' : i.author.kind === 'agent' && i.author.directedBy === undefined)) ?? all.items[0])?.prKey ?? '';
  }, kind);
  expect(key).not.toBe('');
  await page.goto('about:blank');
  await page.goto(`/?token=${token}#tab=queue&view=all&sel=${encodeURIComponent(key)}`);
  const detail = page.getByRole('article');
  await expect(detail).toBeVisible();
  return detail.getByRole('group', { name: 'Actions' });
}

test.describe('The action column of a selected PR', () => {
  test('@AC-F05-1.1 lists every action, each disabled, each described by the one reason', async ({ page }, testInfo) => {
    const actions = await select(page, 'human');
    const names = await actions.getByRole('button').allTextContents();
    expect(names).toEqual([...LABELS, 'Reassign']);
    for (const b of await actions.getByRole('button').all()) {
      await expect(b).toHaveAttribute('aria-disabled', 'true');
      await expect(b).toHaveAccessibleDescription(REASON);
    }
    await shot(page, testInfo, 'AC-F05-1.1', 'action-column-disabled', { fullPage: true });
  });

  test('@AC-F05-1.1 a PR with no accountable human offers "Assign owner" and an owned one "Reassign"', async ({ page }) => {
    const unowned = await select(page, 'agent');
    await expect(unowned.getByRole('button', { name: 'Assign owner' })).toHaveAttribute('aria-disabled', 'true');
    await expect(unowned.getByRole('button', { name: 'Reassign' })).toHaveCount(0);
    const owned = await select(page, 'human');
    await expect(owned.getByRole('button', { name: 'Reassign' })).toBeVisible();
    await expect(owned.getByRole('button', { name: 'Assign owner' })).toHaveCount(0);
  });

  test('@AC-F05-1.1 a click shows the reason and sends nothing at all', async ({ page }) => {
    const actions = await select(page);
    await page.waitForLoadState('networkidle');
    const sent: string[] = [];
    page.on('request', (r) => sent.push(`${r.method()} ${new URL(r.url()).pathname}`));
    for (const label of [...LABELS, /Reassign|Assign owner/]) {
      // Playwright treats aria-disabled as not enabled; a person can still press it, and gets the reason.
      await actions.getByRole('button', { name: label }).click({ force: true });
      await expect(page.getByRole('tooltip').last()).toContainText(REASON);
    }
    // A key the column names does nothing either: no request, no change of address.
    const before = await page.evaluate(() => window.location.hash);
    await page.locator('body').click({ position: { x: 1, y: 1 } });
    for (const key of ['a', 'r', 's']) await page.keyboard.press(key);
    expect(await page.evaluate(() => window.location.hash)).toBe(before);
    await page.waitForTimeout(300);
    expect(sent.filter((s) => !s.startsWith('GET ')), 'nothing is written').toEqual([]);
    expect(sent, 'nothing is even asked').toEqual([]);
  });

  test('@AC-F05-1.1 the keys it names (a, r, s) are listed disabled in the footer and the ? sheet, with the same reason', async ({ page }) => {
    await select(page);
    if (mode(page) !== 'narrow') {
      const foot = page.locator('footer[aria-label="Keyboard hints"]');
      for (const key of ['a', 'r', 's']) await expect(foot.locator('[data-disabled]').filter({ has: page.locator('kbd', { hasText: new RegExp(`^${key}$`) }) }), key).toContainText(`(${REASON})`);
    }
    await page.locator('body').click({ position: { x: 1, y: 1 } });
    await page.keyboard.press('?');
    const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText(`(${REASON})`);
    for (const text of ['Approve', 'Request changes', 'Snooze']) await expect(sheet).toContainText(text);
  });

  test('the column fits this width, keeps its touch targets, and passes the accessibility checks in both themes', async ({ page }) => {
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      const actions = await select(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${scheme} fits`).toBeLessThanOrEqual(0);
      for (const b of await actions.getByRole('button').all()) expect((await b.boundingBox())?.height, `${scheme} target`).toBeGreaterThanOrEqual(43.5);
      expect(await axeViolations(page), scheme).toEqual([]);
      await actions.getByRole('button', { name: 'Approve' }).click({ force: true });
      await expect(page.getByRole('tooltip')).toBeVisible();
      expect(await axeViolations(page), `${scheme} with the reason open`).toEqual([]);
    }
  });
});
