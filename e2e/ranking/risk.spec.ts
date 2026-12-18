import { expect, test, type Page } from '@playwright/test';
import { axeViolations } from '../support/a11y.js';
import { shot } from '../support/shots.js';

// F04 T018 (AC-F04-3.1): the risk tag, the rule that set it and the path that matched, in the Full queue at 390, 768 and 1440 with axe. The dev fixture
// has no rule overrides or unknown tiers, so those are the same rows with their risk changed in the response of `GET /queue`, and the real screen
// draws them. Everything is fictional.
test.use({ reducedMotion: 'reduce' });

const token = process.env.PRDASH_TOKEN ?? 'e2e-launch-token';
const list = (page: Page) => page.getByRole('listbox', { name: 'Pull requests' });
const cards = (page: Page) => list(page).getByRole('option');

const open = async (page: Page, hash: string) => {
  await page.goto(`/?token=${token}${hash}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Full queue' })).toBeVisible();
  await expect(cards(page).first()).toBeVisible();
};

interface Row { author: Record<string, unknown>; risk: string; riskFrom: string; riskRule?: string; riskPath?: string; title: string }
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

test.describe('the risk tag and its rule', () => {
  test('@AC-F04-3.1 the row names the rule, and the details name the rule and the path that matched', async ({ page }, testInfo) => {
    await patchFirst(page, [{ risk: 'high', riskFrom: 'Auth and payments, on src/auth/login.ts', riskRule: 'Auth and payments', riskPath: 'src/auth/login.ts' }]);
    await open(page, '#tab=queue&view=all');
    await expect(cards(page).first()).toContainText('High risk: Auth and payments');
    await cards(page).first().click();
    const why = page.getByRole('article').locator('details.queue-rank');
    await why.locator('summary').click();
    await expect(why.getByText('Risk rule', { exact: true }).locator('xpath=following-sibling::dd[1]')).toHaveText('Auth and payments');
    await expect(why.getByText('Matched path', { exact: true }).locator('xpath=following-sibling::dd[1]')).toHaveText('src/auth/login.ts');
    expect(await axeViolations(page)).toEqual([]);
    await shot(page, testInfo, 'AC-F04-3.1', 'risk-rule-and-path', { fullPage: true });
  });

  test('@AC-F04-3.1 a rule overridden at a repo shows the override\'s name, not the default rule\'s', async ({ page }) => {
    await patchFirst(page, [{ risk: 'low', riskFrom: 'Docs repo override', riskRule: 'Docs repo override' }, { risk: 'high', riskFrom: 'Auth and payments, on src/auth/login.ts', riskRule: 'Auth and payments', riskPath: 'src/auth/login.ts' }]);
    await open(page, '#tab=queue&view=all');
    await expect(cards(page).nth(0)).toContainText('Low risk: Docs repo override');
    await expect(cards(page).nth(1)).toContainText('High risk: Auth and payments');
  });

  test('@AC-F04-3.1 a tier no rule could judge says "Risk unknown" with its reason, never Low, and names no rule', async ({ page }, testInfo) => {
    await patchFirst(page, [{ risk: 'unknown', riskFrom: 'no risk rule gives it a tier, or one could not be judged' }]);
    await open(page, '#tab=queue&view=all');
    const first = cards(page).first();
    await expect(first).toContainText('Risk unknown');
    await expect(first).not.toContainText(/Low risk/);
    await first.click();
    const why = page.getByRole('article').locator('details.queue-rank');
    await why.locator('summary').click();
    await expect(why.getByText('Risk rule', { exact: true }).locator('xpath=following-sibling::dd[1]')).toHaveText(/no risk rule gives it a tier/);
    await expect(why.getByText('Matched path', { exact: true }).locator('xpath=following-sibling::dd[1]')).toHaveText('none');
    expect(await axeViolations(page)).toEqual([]);
    await shot(page, testInfo, 'AC-F04-3.1', 'risk-unknown', { fullPage: true });
  });
});
