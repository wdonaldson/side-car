import { expect, test, type Page } from '@playwright/test';
import { axeViolations } from '../support/a11y.js';
import { shot } from '../support/shots.js';

// F04 T017 (AC-F04-1.2, AC-F04-2.1): who wrote a PR and who is accountable, in the Full queue at
// 390, 768 and 1440 with axe. The Author column and the views run on the dev fixture (50 fictional PRs: agents with and without a person directing
// them); the cases the fixture does not have (an owner not known yet, a type not known) are the same rows with
// those facts changed in the response of `GET /queue`, so the real screen draws them. Everything is fictional. (The risk tag is T018: risk.spec.ts.)
test.use({ reducedMotion: 'reduce' });

const token = process.env.PRDASH_TOKEN ?? 'e2e-launch-token';
const list = (page: Page) => page.getByRole('listbox', { name: 'Pull requests' });
const cards = (page: Page) => list(page).getByRole('option');

const open = async (page: Page, hash: string) => {
  await page.goto(`/?token=${token}${hash}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Full queue' })).toBeVisible();
  await expect(cards(page).first()).toBeVisible();
};

interface Row { author: Record<string, unknown>; risk: string; riskFrom: string; title: string }
/** Changes the first rows of the queue read, so the screen shows a case the fixture does not hold. */
const patchFirst = async (page: Page, rows: Partial<Row>[]): Promise<void> => {
  await page.route('**/api/v1/queue?*', async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { items: Row[] };
    rows.forEach((r, i) => {
      const item = body.items[i];
      if (item !== undefined) Object.assign(item, r);
    });
    await route.fulfill({ response: res, json: body });
  });
};

test.describe('the Author column and the No owner badge', () => {
  test('@AC-F04-1.2 an agent PR with an accountable human shows the agent and "for <name>", and no badge', async ({ page }, testInfo) => {
    await open(page, '#tab=queue&view=agent');
    const directed = cards(page).filter({ hasText: /\(for [A-Z]/ });
    await expect(directed.first()).toBeVisible();
    await expect(directed.first().getByText('No owner')).toHaveCount(0);
    expect(await axeViolations(page)).toEqual([]);
    await shot(page, testInfo, 'AC-F04-1.2', 'author-agent-for-name', { fullPage: true });
  });

  test('@AC-F04-2.1 an agent PR nobody is accountable for has the No owner badge, and the Unowned view lists exactly those', async ({ page }, testInfo) => {
    await open(page, '#tab=queue&view=unowned');
    const all = await cards(page).count();
    expect(all).toBeGreaterThan(0);
    for (const card of await cards(page).all()) await expect(card.getByText('No owner')).toBeVisible();
    // The Agent-authored view holds the same PRs, and those with an owner besides.
    await page.goto(`/?token=${token}#tab=queue&view=agent`);
    await expect(cards(page).first()).toBeVisible();
    expect(await cards(page).count()).toBeGreaterThan(all);
    expect(await cards(page).getByText('No owner').count()).toBe(all);
    await page.goto(`/?token=${token}#tab=queue&view=unowned`);
    await expect(cards(page).first()).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
    await shot(page, testInfo, 'AC-F04-2.1', 'unowned-no-owner-badge', { fullPage: true });
  });

  test('@AC-F04-2.1 an owner not known yet is said, not badged; a type not known is said as such', async ({ page }, testInfo) => {
    await patchFirst(page, [
      { author: { kind: 'agent', agent: 'Autofix Agent', ownerUnknown: true } },
      { author: { kind: 'unknown', name: 'svc-build' } },
      { author: { kind: 'agent', agent: 'Autofix Agent' } },
    ]);
    await open(page, '#tab=queue&view=all');
    const [first, second, third] = [cards(page).nth(0), cards(page).nth(1), cards(page).nth(2)];
    await expect(first).toContainText('(owner not known yet)');
    await expect(first.getByText('No owner')).toHaveCount(0);
    await expect(second).toContainText('(author type not known)');
    await expect(second.getByText('No owner')).toHaveCount(0);
    await expect(third.getByText('No owner')).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
    await shot(page, testInfo, 'AC-F04-2.1', 'author-not-known', { fullPage: true });
  });
});
