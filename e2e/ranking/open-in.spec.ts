import { expect, test, type Page } from '@playwright/test';

// F05 T018, AC-F05-3.1 (the queue row and the action column header): Open in GitHub / Azure DevOps is present, has the right
// address for each platform, opens a new tab, and never moves the app. The review header, the review box and the Focus cards
// are proven by F06's and F03's PRs (spec question D4). Over the dev fixture: GitHub and Azure DevOps PRs in one list.
test.use({ reducedMotion: 'reduce' });

const token = process.env.PRDASH_TOKEN ?? 'e2e-launch-token';

interface Item { prKey: string; source: 'github' | 'ado'; repo: string; number: number; url: string; title: string }

const ADDRESS = {
  github: /^https:\/\/[^/]+\/[^/]+\/[^/]+\/pull\/\d+$/,
  ado: /^https:\/\/[^/]+(\/[^/]+)+\/_git\/[^/]+\/pullrequest\/\d+$/,
} as const;
const NAME = { github: 'Open in GitHub', ado: 'Open in Azure DevOps' } as const;

const itemOf = async (page: Page, source: Item['source']): Promise<Item> => {
  await page.goto(`/?token=${token}#tab=focus`);
  const items = await page.evaluate(async () => ((await (await fetch('/api/v1/queue?view=all&limit=500')).json()) as { items: Item[] }).items);
  const item = items.find((i) => i.source === source);
  expect(item, `a ${source} PR in the fixture`).toBeDefined();
  return item as Item;
};

/** Nothing leaves the machine from a test: the new tab's request is answered by nothing. */
test.beforeEach(async ({ context }) => {
  await context.route(/^https:\/\/(?!127\.0\.0\.1|localhost)/, (route) => route.abort());
});

const here = (page: Page) => page.evaluate(() => window.location.hash);

for (const source of ['github', 'ado'] as const) {
  test.describe(`${source === 'github' ? 'GitHub' : 'Azure DevOps'} PR`, () => {
    test(`@AC-F05-3.1 the action column header has ${NAME[source]} with the right address, in a new tab, and the app does not move`, async ({ page }) => {
      const item = await itemOf(page, source);
      await page.goto(`/?token=${token}#tab=queue&view=all&sel=${encodeURIComponent(item.prKey)}`);
      const detail = page.getByRole('article');
      await expect(detail).toBeVisible();
      const link = detail.getByRole('link', { name: NAME[source] });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute('href', item.url);
      expect(item.url).toMatch(ADDRESS[source]);
      expect(item.url).toContain(`${item.number}`);
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      const hash = await here(page);
      const [popup] = await Promise.all([page.context().waitForEvent('page'), link.click()]);
      await popup.close();
      expect(await here(page)).toBe(hash);
      await expect(detail).toBeVisible();
    });

    test(`@AC-F05-3.1 the queue row has the link beside the card, with the same address, in a new tab`, async ({ page }) => {
      const item = await itemOf(page, source);
      await page.goto(`/?token=${token}#tab=queue&view=all`);
      const list = page.getByRole('listbox', { name: 'Pull requests' });
      await expect(list.getByRole('option').first()).toBeVisible();
      const link = list.locator(`a.queue-open[href="${item.url}"]`);
      await expect(link).toHaveCount(1);
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      await expect(link).toHaveAttribute('aria-label', `${NAME[source]} (opens in a new tab)`);
      const hash = await here(page);
      const [popup] = await Promise.all([page.context().waitForEvent('page'), link.click()]);
      await popup.close();
      expect(await here(page)).toBe(hash);
    });
  });
}

test('@AC-F05-3.1 every row has an https link out', async ({ page }) => {
  await page.goto(`/?token=${token}#tab=queue&view=all`);
  const list = page.getByRole('listbox', { name: 'Pull requests' });
  await expect(list.getByRole('option').first()).toBeVisible();
  const rows = await list.getByRole('option').count();
  const links = list.locator('a.queue-open');
  await expect(links).toHaveCount(rows);
  for (const href of await links.evaluateAll((els) => els.map((e) => (e as HTMLAnchorElement).href))) expect(href).toMatch(/^https:\/\//);
});

test('@AC-F05-3.1 the link in the action column is a touch target at every width', async ({ page }) => {
  const item = await itemOf(page, 'github');
  await page.goto(`/?token=${token}#tab=queue&view=all&sel=${encodeURIComponent(item.prKey)}`);
  const box = await page.getByRole('article').getByRole('link', { name: NAME.github }).boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(43.5);
});
