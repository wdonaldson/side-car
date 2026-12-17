import { expect, test, type Page } from '@playwright/test';
import { expectAccessible } from '../support/a11y.js';
import { shot as takeShot } from '../support/shots.js';
import { noSidewaysScroll, token } from './helpers.js';

// F18 edge cases (T007): a place that no longer exists (a PR merged meanwhile) returns to its list with a note, and a
// deep link to a PR the user cannot see says so and opens Focus. The stand-in status reads the Full queue and History
// the dev fixture serves (fictional Contoso data). The spec lists these as edge cases without AC ids, so the tests
// are not tagged. Phone (390), tablet (768) and desktop (1440).
test.use({ reducedMotion: 'reduce' });

const here = (page: Page) => page.evaluate(() => window.location.hash);
const shot = (page: Page, testInfo: { project: { name: string }; title: string }, name: string) => takeShot(page, testInfo, '', name);

/** A key that is open, and one that is closed (in History), from what the service serves. */
async function keys(page: Page): Promise<{ open: string; closed: string }> {
  await page.goto(`/?token=${token}#tab=focus`);
  await expect(page.getByRole('heading', { level: 1, name: 'Focus' })).toBeVisible();
  return page.evaluate(async () => {
    const queue = (await (await fetch('/api/v1/queue?view=all&limit=500')).json()) as { items: { prKey: string }[] };
    const history = (await (await fetch('/api/v1/history')).json()) as { entries: { prKey: string }[] };
    return { open: queue.items[0]?.prKey ?? '', closed: history.entries[0]?.prKey ?? '' };
  });
}

const link = (hash: string) => `/?token=${token}${hash}`;
const note = (page: Page, text: RegExp) => page.locator('.app-place-note').filter({ hasText: text });

test.describe('a place that no longer exists', () => {
  test('a PR merged meanwhile returns to its list with a note, and the view is kept', async ({ page }, testInfo) => {
    const { closed } = await keys(page);
    expect(closed).not.toBe('');
    await page.goto(link(`#tab=queue&view=all&sel=${encodeURIComponent(closed)}`));
    await expect(note(page, /is no longer open/)).toBeVisible();
    await expect(note(page, /merged or closed/)).toBeVisible();
    await expect.poll(() => here(page)).toBe('#tab=queue&view=all');
    await expect(page.getByRole('listbox', { name: 'Pull requests' })).toBeVisible();
    await expect(note(page, /no longer open/)).toHaveAttribute('role', 'status');
    await noSidewaysScroll(page);
    await shot(page, testInfo, 'place-closed-note');
    await expectAccessible(page, 'the note');
  });

  test('Dismiss removes the note and keeps the list', async ({ page }) => {
    const { closed } = await keys(page);
    await page.goto(link(`#tab=queue&view=all&sel=${encodeURIComponent(closed)}`));
    await expect(note(page, /no longer open/)).toBeVisible();
    const button = page.getByRole('button', { name: 'Dismiss' });
    expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(43.5);
    await button.click();
    await expect(note(page, /no longer open/)).toBeHidden();
    await expect(page.getByRole('listbox', { name: 'Pull requests' })).toBeVisible();
  });

  test('Back from the list does not return to the dead link', async ({ page }) => {
    const { closed } = await keys(page);
    await page.goto(link('#tab=queue&view=all'));
    await expect(page.getByRole('listbox', { name: 'Pull requests' })).toBeVisible();
    await page.evaluate((key) => {
      window.history.pushState(null, '', `#tab=health`);
      window.history.pushState(null, '', `#tab=queue&view=all&sel=${encodeURIComponent(key)}`);
      window.history.back();
    }, closed);
    await page.evaluate(() => window.history.forward());
    await expect(note(page, /no longer open/)).toBeVisible();
    await expect.poll(() => here(page)).toBe('#tab=queue&view=all');
  });
});

test.describe('a deep link to a PR the user cannot see', () => {
  test('says so and opens Focus', async ({ page }, testInfo) => {
    await page.goto(link(`#tab=queue&sel=${encodeURIComponent('gh:github.com/nobody/secret#9')}`));
    await expect(note(page, /You cannot open nobody\/secret#9/)).toBeVisible();
    await expect(note(page, /no access|not in a source/)).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Focus' })).toBeVisible();
    await expect.poll(() => here(page)).toBe('#tab=focus');
    await noSidewaysScroll(page);
    await shot(page, testInfo, 'place-unseen-note');
    await expectAccessible(page, 'the note');
  });

  test('puts text from the address in the note as text, never as markup', async ({ page }) => {
    await page.goto(link(`#tab=queue&sel=${encodeURIComponent('<img src=x onerror=alert(1)>/a#1')}`));
    await expect(page.getByRole('heading', { level: 1, name: 'Focus' })).toBeVisible();
    await expect(note(page, /You cannot open/)).toBeVisible();
    await expect(page.locator('.app-place-note img')).toHaveCount(0);
  });
});

test.describe('a place that still exists', () => {
  test('an open PR opens in the queue as before, with no note', async ({ page }) => {
    const { open } = await keys(page);
    expect(open).not.toBe('');
    await page.goto(link(`#tab=queue&view=all&sel=${encodeURIComponent(open)}`));
    await expect(page.locator('.queue-detail__title')).toBeVisible();
    await page.waitForTimeout(400);
    await expect(page.locator('.app-place-note')).toHaveCount(0);
    expect(await here(page)).toContain('sel=');
  });
});
