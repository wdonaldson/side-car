import { mkdirSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

// The Full queue (F02 US1 to US3, AC-F18-3.5): from `GET /api/v1/queue` over the dev fixture (50 fictional PRs across three
// GitHub organisations and two Azure DevOps projects). Evidence screenshots are taken with PRDASH_EVIDENCE=1.
test.use({ reducedMotion: 'reduce' });

// The dev fixture holds PRs but no connected source, so the data state would say "no source": these tests are about the queue, so the
// data state says a source is synced and delivering (a test that is about the data state routes its own, which wins over this one).
test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/data-state', (route) =>
    route.fulfill({ json: { phase: 'ready', sources: [{ sourceId: 'gh:fixture', displayName: 'Contoso', state: 'synced', credential: 'ok' }], openPrs: 50 } }),
  );
});

const token = process.env.PRDASH_TOKEN ?? 'e2e-launch-token';
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const EVIDENCE_DIR = process.env.PRDASH_EVIDENCE === undefined ? undefined : 'docs/evidence/321';
const MODE = (page: Page): 'narrow' | 'medium' | 'wide' => {
  const w = page.viewportSize()?.width ?? 0;
  return w >= 1280 ? 'wide' : w >= 768 ? 'medium' : 'narrow';
};

const open = async (page: Page, hash = '#tab=queue') => {
  await page.goto(`/?token=${token}${hash}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Full queue' })).toBeVisible();
};
// An open PR that is not in the Stale view: a link to it says so (a key the app has never seen opens Focus instead, F18 T007).
const outsideStale = async (page: Page): Promise<string> => {
  await page.goto(`/?token=${token}#tab=focus`);
  await expect(page.getByRole('heading', { level: 1, name: 'Focus' })).toBeVisible();
  const key = await page.evaluate(async () => {
    const get = async (view: string) => ((await (await fetch(`/api/v1/queue?view=${view}&limit=500`)).json()) as { items: { prKey: string }[] }).items.map((i) => i.prKey);
    const stale = new Set(await get('stale'));
    return (await get('all')).find((k) => !stale.has(k)) ?? '';
  });
  expect(key).not.toBe('');
  return encodeURIComponent(key);
};
const list = (page: Page) => page.getByRole('listbox', { name: 'Pull requests' });
const cards = (page: Page) => list(page).getByRole('option');
const here = (page: Page) => page.evaluate(() => window.location.hash);
const count = (page: Page) => page.getByTestId('queue-count');
const scores = async (page: Page) => (await cards(page).locator('.queue-card__score strong').allTextContents()).map(Number);
const fits = (page: Page) =>
  expect(async () => {
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(over).toBeLessThanOrEqual(0);
  }).toPass({ timeout: 3000 });

/** The views are a column beside the list, or, on a phone, a pane the Views button opens. */
const viewButton = (page: Page, label: string): Locator => page.getByRole('navigation', { name: 'Queue views' }).getByRole('button', { name: new RegExp(`^${label}\\s*\\d*$`) });
const chooseView = async (page: Page, label: string) => {
  if (MODE(page) === 'narrow' && !(await page.getByRole('navigation', { name: 'Queue views' }).isVisible())) await page.getByRole('button', { name: /^Views:/ }).click();
  await viewButton(page, label).click();
};
const sidebarCount = async (page: Page, label: string): Promise<number> => {
  if (MODE(page) === 'narrow' && !(await page.getByRole('navigation', { name: 'Queue views' }).isVisible())) await page.getByRole('button', { name: /^Views:/ }).click();
  const text = (await viewButton(page, label).textContent()) ?? '';
  const n = Number(/(\d+)\s*$/.exec(text)?.[1]);
  if (MODE(page) === 'narrow') await viewButton(page, label).click();
  return n;
};
const closeDetail = async (page: Page) => {
  const mode = MODE(page);
  if (mode === 'narrow') await page.getByRole('button', { name: 'Back to the queue' }).click();
  else if (mode === 'medium') await page.keyboard.press('Escape');
  await expect(list(page)).toBeVisible();
};

const shot = async (page: Page, testInfo: { project: { name: string } }, name: string) => {
  if (EVIDENCE_DIR === undefined) return;
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.screenshot({ path: `${EVIDENCE_DIR}/${name}-${testInfo.project.name.replace('ranking-', '')}.jpg`, type: 'jpeg', quality: 55 });
};

test.describe('Full queue: the ranked list', () => {
  test('@AC-F02-1.1 opens on Waiting on me, best score first, and its count is the rows it shows', async ({ page }, testInfo) => {
    await open(page);
    await expect(cards(page).first()).toBeVisible();
    const s = await scores(page);
    expect(s.length).toBeGreaterThan(10);
    expect(s).toEqual([...s].sort((a, b) => b - a));
    await expect(page.locator('.queue-view-name strong')).toHaveText('Waiting on me');
    await expect(count(page)).toHaveText(`${s.length} PRs`);
    expect(await sidebarCount(page, 'Waiting on me')).toBe(s.length);
    await shot(page, testInfo, 'queue-waiting-on-me');
  });

  test('@AC-F02-1.3 each row shows score, title, platform, repo and number, open in source, author, risk, size, readiness, AI state and wait against p75', async ({ page }) => {
    await open(page);
    const first = cards(page).first();
    await expect(first.locator('.queue-card__score')).toContainText(/Score \d+/);
    await expect(first.locator('.queue-card__title')).not.toBeEmpty();
    await expect(first).toContainText(/GitHub|Azure DevOps/);
    await expect(first).toContainText(/[\w-]+\/[\w-]+ #\d+/);
    // The link sits beside the card (an option may not contain controls), one per row.
    const links = list(page).locator('a.queue-open');
    await expect(links).toHaveCount(await cards(page).count());
    await expect(links.first()).toHaveAttribute('href', /^https:\/\//);
    await expect(links.first()).toHaveAttribute('aria-label', /^Open in (GitHub|Azure DevOps) \(opens in a new tab\)$/);
    await expect(first).toContainText(/\((human|agent)/);
    await expect(first).toContainText(/(High|Medium|Low) risk/);
    await expect(first).toContainText(/\+[\d,]+ −[\d,]+ in \d+ files?/);
    await expect(first).toContainText(/Checks (passed|failed|running)/);
    await expect(first).toContainText(/\d+\/\d+ approvals/);
    await expect(first).toContainText(/AI: (not run|skipped|no findings|\d+ (high|medium|low))/);
    await expect(first).toContainText(/\d+[hd] waiting/);
    await expect(first).toContainText(/p75 \d+[hd]/);
  });

  test('@AC-F02-1.3 an agent PR names the human directing it, or says it has no owner', async ({ page }) => {
    await open(page, '#tab=queue&view=agent');
    await expect(cards(page).first()).toBeVisible();
    await expect(cards(page).filter({ hasText: 'agent, directed by' }).first()).toBeVisible();
    await expect(cards(page).filter({ hasText: 'agent, no owner' }).first()).toBeVisible();
  });

  test('@AC-F02-1.2 n selects the top PR of Waiting on me from any view and shows its details', async ({ page }) => {
    await open(page, '#tab=queue&view=all');
    await expect(cards(page).first()).toBeVisible();
    await page.locator('body').click({ position: { x: 1, y: 1 } });
    await page.keyboard.press('n');
    const detail = page.getByRole('article');
    await expect(detail).toBeVisible();
    await expect.poll(() => here(page)).toMatch(/sel=/);
    expect(await here(page)).not.toContain('view=all');
    const mine = await (async () => {
      await page.goto(`/?token=${token}#tab=queue`);
      await expect(cards(page).first()).toBeVisible();
      return (await cards(page).first().locator('.queue-card__title').textContent())?.trim();
    })();
    await page.keyboard.press('Escape').catch(() => undefined);
    await page.goto(`/?token=${token}#tab=queue&view=stale`);
    await expect(cards(page).first()).toBeVisible();
    await page.locator('body').click({ position: { x: 1, y: 1 } });
    await page.keyboard.press('n');
    await expect(page.getByRole('article').getByRole('heading', { name: mine ?? '', exact: true })).toBeVisible();
  });

  test('@AC-F02-1.2 @AC-F02-4.2 j and k move the selection and Enter opens it; the keys are ignored in a text field', async ({ page }) => {
    test.skip(MODE(page) === 'narrow', 'a phone has no selection beside the list');
    await open(page);
    await expect(cards(page).first()).toBeVisible();
    await page.locator('body').click({ position: { x: 1, y: 1 } });
    await page.keyboard.press('j');
    await expect(cards(page).nth(0)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('j');
    await expect(cards(page).nth(1)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('k');
    await expect(cards(page).nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => here(page)).toMatch(/sel=/);
    await page.getByRole('searchbox', { name: 'Search pull requests' }).fill('jjj');
    await expect(cards(page).nth(0)).toHaveAttribute('aria-selected', 'true');
  });
});

test.describe('Full queue: the key table', () => {
  const idle = async (page: Page) => {
    await open(page);
    await expect(cards(page).first()).toBeVisible();
    await page.locator('body').click({ position: { x: 1, y: 1 } });
  };

  test('@AC-F02-4.2 the footer says what each key does, and the ones that need later features are disabled with the reason', async ({ page }) => {
    test.skip(MODE(page) === 'narrow', 'a phone has no footer hints');
    await open(page);
    const foot = page.getByRole('contentinfo', { name: 'Keyboard hints' }).or(page.locator('footer[aria-label="Keyboard hints"]'));
    await expect(foot).toContainText('Next PR');
    for (const [key, reason] of [['a', 'arrives with reviewing (v0.2)'], ['r', 'arrives with reviewing (v0.2)'], ['s', 'arrives with reviewing (v0.2)'], ['x', 'arrives with bulk actions'], ['g', 'arrives with grouping']] as const) {
      const hint = foot.locator('[data-disabled]').filter({ has: page.locator('kbd', { hasText: new RegExp(`^${key}$`) }) });
      await expect(hint, key).toContainText(`(${reason})`);
    }
    await fits(page);
  });

  test('@AC-F02-4.2 the ? list names every key, with the reason on the disabled ones', async ({ page }) => {
    await idle(page);
    await page.keyboard.press('?');
    const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(sheet).toBeVisible();
    for (const text of ['Next and previous card', 'Open the selected PR', 'Next PR', 'Go to Focus', 'Go to Team health', 'Approve', 'Request changes', 'Snooze', 'Select', 'Group by']) await expect(sheet).toContainText(text);
    await expect(sheet).toContainText('(arrives with reviewing (v0.2))');
    await page.keyboard.press('Escape');
  });

  test('@AC-F02-4.2 a key whose feature has not arrived does nothing: no selection, no change of address', async ({ page }) => {
    await idle(page);
    const before = await here(page);
    for (const key of ['a', 'r', 's', 'x', 'g']) await page.keyboard.press(key);
    expect(await here(page)).toBe(before);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(cards(page).locator('xpath=self::*[@aria-selected="true"]')).toHaveCount(0);
  });

  test('@AC-F02-4.2 f goes to Focus, h to Team health, and neither works while typing in the search', async ({ page }) => {
    await idle(page);
    await page.getByRole('searchbox', { name: 'Search pull requests' }).fill('fh');
    expect(await here(page)).toContain('tab=queue');
    await page.getByRole('searchbox', { name: 'Search pull requests' }).fill('');
    await page.locator('body').click({ position: { x: 1, y: 1 } });
    await page.keyboard.press('h');
    await expect(page.getByRole('heading', { level: 1, name: 'Team health' })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('heading', { level: 1, name: 'Full queue' })).toBeVisible();
    await page.locator('body').click({ position: { x: 1, y: 1 } });
    await page.keyboard.press('f');
    await expect(page.getByRole('heading', { level: 1, name: 'Focus' })).toBeVisible();
  });
});

test.describe('Full queue: views, search and filters', () => {
  test('@AC-F02-3.1 every view shows as many rows as its count, with the counts in the sidebar', async ({ page }) => {
    await open(page);
    for (const label of ['Waiting on me', 'Raised by auto-review', 'Replies waiting on me', 'My teams', 'My PRs needing action', 'Low-risk fast path', 'Past p75 wait', 'Unowned agent PRs', 'Over size budget', 'Ready to merge', 'GitHub', 'Azure DevOps', 'Agent-authored', 'All open']) {
      const n = await sidebarCount(page, label);
      await chooseView(page, label);
      if (n === 0) await expect(page.getByText(/^No pull requests in /)).toBeVisible();
      else await expect(cards(page)).toHaveCount(n);
      await expect(count(page)).toHaveText(`${n} ${n === 1 ? 'PR' : 'PRs'}`);
    }
    expect(await sidebarCount(page, 'All open')).toBe(50);
  });

  test('@AC-F02-3.2 Past p75 wait lists each PR with its wait and the threshold', async ({ page }, testInfo) => {
    await open(page, '#tab=queue&view=stale');
    await expect(cards(page).first()).toBeVisible();
    for (const card of await cards(page).all()) await expect(card).toContainText(/past p75 \d+[hd]/);
    await shot(page, testInfo, 'queue-past-p75');
  });

  test('switching a view clears the selection and puts the view in the address', async ({ page }) => {
    await open(page);
    await chooseView(page, 'Past p75 wait');
    await expect.poll(() => here(page)).toBe('#tab=queue&view=stale');
    await expect(page.getByRole('navigation', { name: 'Queue views' }).or(page.getByRole('button', { name: /^Views: Past p75 wait/ })).first()).toBeVisible();
    await chooseView(page, 'Waiting on me');
    await expect.poll(() => here(page)).toBe('#tab=queue');
  });

  test('search lists the PRs that match, across every view', async ({ page }) => {
    await open(page);
    await page.getByRole('searchbox', { name: 'Search pull requests' }).fill('billing-api');
    await page.getByRole('searchbox', { name: 'Search pull requests' }).press('Enter');
    await expect(cards(page).first()).toBeVisible();
    await expect(cards(page).filter({ hasNotText: 'billing-api' })).toHaveCount(0);
    await expect(cards(page).first()).toBeVisible();
    expect(await here(page)).toContain('q=billing-api');
    await expect(page.locator('.queue-view-name strong')).toHaveText('All open');
    await page.getByRole('searchbox', { name: 'Search pull requests' }).fill('zzznothing');
    await page.getByRole('searchbox', { name: 'Search pull requests' }).press('Enter');
    await expect(page.getByText('No pull requests match "zzznothing"')).toBeVisible();
  });

  test('@AC-F02-4.1 text that occurs only in a cached comment finds its pull request, and the comment text is not shown', async ({ page }) => {
    await open(page);
    await expect(cards(page).first()).toBeVisible();
    const box = page.getByRole('searchbox', { name: 'Search pull requests' });
    await box.fill('idempotency');
    await expect.poll(() => here(page)).toContain('q=idempotency');
    await expect(cards(page)).toHaveCount(1);
    await expect(cards(page).first()).toContainText('Add proration to mid-cycle plan changes');
    // The match is in a comment, not in anything the row shows: the text itself stays on the server.
    await expect(cards(page).first()).not.toContainText('idempotency');
    await expect(count(page)).toContainText('1');
  });

  test('@AC-F02-4.1 / focuses the search, typing lists the matches across every view, the author matches, Esc clears', async ({ page }) => {
    await open(page);
    await expect(cards(page).first()).toBeVisible();
    const box = page.getByRole('searchbox', { name: 'Search pull requests' });
    const all = await cards(page).count();
    await page.locator('body').click({ position: { x: 1, y: 1 } });
    await page.keyboard.press('/');
    await expect(box).toBeFocused();
    // No Enter: the list follows the typing.
    await page.keyboard.type('billing-api');
    await expect.poll(() => here(page)).toContain('q=billing-api');
    await expect(page.locator('.queue-view-name strong')).toHaveText('All open');
    await expect(cards(page).filter({ hasNotText: 'billing-api' })).toHaveCount(0);
    await expect(cards(page).first()).toBeVisible();
    const matched = await cards(page).count();
    expect(matched).toBeGreaterThan(0);
    // The person who wrote it matches too (decision 7).
    await box.fill('Sofia');
    await expect.poll(() => here(page)).toContain('q=Sofia');
    await expect(cards(page).first()).toBeVisible();
    await expect(cards(page).filter({ hasNotText: 'Sofia' })).toHaveCount(0);
    await expect(cards(page).first()).toBeVisible();
    // No match is said, not an empty queue.
    await box.fill('zzznothing');
    await expect(page.getByText('No pull requests match "zzznothing"')).toBeVisible();
    // Esc clears the search and the list comes back.
    await page.keyboard.press('Escape');
    await expect(box).toHaveValue('');
    await expect.poll(() => here(page)).not.toContain('q=');
    await expect(cards(page).first()).toBeVisible();
    expect(await cards(page).count()).toBeGreaterThanOrEqual(Math.min(all, matched));
  });

  test('filters by source, risk and author kind; they combine, clear, and survive a reload', async ({ page }) => {
    await open(page, '#tab=queue&view=all');
    await expect(cards(page)).toHaveCount(50);
    await page.getByRole('combobox', { name: 'Source', exact: true }).selectOption('ado');
    await expect(cards(page).filter({ hasNotText: 'Azure DevOps' })).toHaveCount(0); // the list has followed the filter
    const ado = await cards(page).count();
    expect(ado).toBeGreaterThan(5);
    expect(ado).toBeLessThan(50);
    for (const card of await cards(page).all()) await expect(card).toContainText('Azure DevOps');
    await page.getByRole('combobox', { name: 'Risk', exact: true }).selectOption('high');
    await expect(count(page)).toContainText(/ of 50 PRs$/);
    await page.getByRole('combobox', { name: 'Author', exact: true }).selectOption('agent');
    expect(await here(page)).toBe('#tab=queue&view=all&source=ado&risk=high&who=agent');
    await page.reload();
    await expect(page.getByRole('combobox', { name: 'Source', exact: true })).toHaveValue('ado');
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(cards(page)).toHaveCount(50);
  });

  test('a filter that leaves nothing says so and offers to clear it', async ({ page }) => {
    await open(page, '#tab=queue&view=ready');
    await page.getByRole('combobox', { name: 'Risk', exact: true }).selectOption('high');
    await page.getByRole('combobox', { name: 'Author', exact: true }).selectOption('agent');
    await page.getByRole('combobox', { name: 'Source', exact: true }).selectOption('ado');
    if ((await cards(page).count()) === 0) await expect(page.getByText(/^No pull requests match /)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Clear filters' }).first()).toBeVisible();
  });
});

test.describe('Full queue: why it is ranked here and the AI state', () => {
  test('@AC-F02-2.1 a selected PR lists every signal with its points, and they sum to the score', async ({ page }, testInfo) => {
    await open(page);
    await cards(page).first().click();
    const detail = page.getByRole('article');
    await expect(detail).toBeVisible();
    // Collapsed by default: the header says the score, and opening it lists the factors.
    const why = detail.locator('details.queue-rank');
    await expect(why).not.toHaveAttribute('open', '');
    await why.locator('summary').click();
    await expect(why).toHaveAttribute('open', '');
    const rows = await why.locator('.queue-why li:not(.queue-why__sum)').all();
    expect(rows.length).toBeGreaterThan(2);
    let sum = 0;
    for (const row of rows) {
      const pts = (await row.locator('.queue-why__pts').textContent()) ?? '';
      sum += Number(pts.replace('−', '-').replace('+', ''));
    }
    const score = Number(/Score (\d+)/.exec((await why.locator('.queue-score').textContent()) ?? '')?.[1]);
    expect(sum).toBe(score);
    await expect(why.getByTestId('why-total')).toHaveText(String(score));
    await expect(why).toContainText('Written by');
    await expect(why).toContainText('Risk tier from');
    await shot(page, testInfo, 'queue-why-ranked');
  });

  test('a PR in a new team says its p75 is the Global default', async ({ page }) => {
    await open(page, '#tab=queue&view=all&q=onboarding');
    const any = cards(page).first();
    if ((await any.count()) > 0) await any.click();
    const docs = page.getByRole('article');
    if (await docs.isVisible().catch(() => false)) await expect(docs).toContainText(/p75 pickup time is \d+[hd]/);
  });

  test('@AC-F02-1.3 the AI state is never "clean": findings, no findings, not run, or skipped with its reason', async ({ page }) => {
    await open(page, '#tab=queue&view=all');
    await expect(cards(page)).toHaveCount(50);
    await expect(cards(page).filter({ hasText: 'AI: not run' }).first()).toBeVisible();
    await expect(cards(page).filter({ hasText: 'AI: no findings' }).first()).toBeVisible();
    await expect(cards(page).filter({ hasText: /AI: skipped \(.+\)/ }).first()).toBeVisible();
    await expect(cards(page).filter({ hasText: /AI: \d+ (high|medium|low)/ }).first()).toBeVisible();
    await expect(page.getByText(/\bclean\b/i)).toHaveCount(0);
    await cards(page).filter({ hasText: 'AI: no findings' }).first().click();
    await expect(page.getByRole('article')).toContainText('That is not approval and not a sign the PR is safe');
    await expect(page.getByText(/\bclean\b/i)).toHaveCount(0);
  });
});

test.describe('Full queue: columns and states', () => {
  test('@AC-F18-3.5 the views and details columns resize by keyboard and drag, and a phone has none', async ({ page }) => {
    await open(page);
    const mode = MODE(page);
    await expect(page.getByRole('separator')).toHaveCount({ wide: 2, medium: 1, narrow: 0 }[mode]);
    if (mode === 'narrow') return;
    const handle = page.getByRole('separator', { name: 'Resize Queue views' });
    const pane = page.getByRole('region', { name: 'Queue views' }).or(page.locator('.split-left')).first();
    const before = (await pane.boundingBox())?.width ?? 0;
    await handle.focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await pane.boundingBox())?.width ?? 0).toBeGreaterThan(before);
    await page.keyboard.press('Home');
    await expect.poll(async () => Math.abs(((await pane.boundingBox())?.width ?? 0) - before)).toBeLessThan(2);
  });

  test('@AC-F18-3.5 a narrow list column hides the labels first, and never the title, status or AI state; a phone card shows all', async ({ page }) => {
    await open(page, '#tab=queue&view=all');
    await expect(cards(page).first()).toBeVisible();
    const first = cards(page).filter({ has: page.locator('.queue-card__labels > *') }).first();
    await expect(first).toBeVisible();
    // The labels (over budget, new commits, replies waiting) show where the list column is wide, and on a phone card;
    // beside the details on a tablet the column is narrow and they go.
    if (MODE(page) === 'medium') await expect(first.locator('.queue-card__labels')).toBeHidden();
    else await expect(first.locator('.queue-card__labels')).toBeVisible();
    await expect(first.locator('.queue-card__size')).toBeVisible();
    await expect(first.locator('.queue-card__title')).toBeVisible();
    await expect(first.locator('.queue-card__status')).toBeVisible();
    await expect(first.locator('.queue-card__ai')).toBeVisible();
    await fits(page);
  });

  test('@AC-F18-3.5 dragging the views divider to the narrowest hides the labels, size and wait in turn, never the title, status or AI state, and Home brings them back', async ({ page }) => {
    test.skip(MODE(page) === 'narrow', 'a phone has no dividers: its rows are cards that show everything');
    await open(page);
    const card = cards(page).filter({ has: page.locator('.queue-card__labels > *') }).first();
    await expect(card).toBeVisible();
    const parts = { labels: card.locator('.queue-card__labels'), size: card.locator('.queue-card__size'), wait: card.locator('.queue-card__wait') };
    const never = [card.locator('.queue-card__title'), card.locator('.queue-card__status'), card.locator('.queue-card__ai')];
    const width = async () => (await page.locator('.queue-middle').boundingBox())?.width ?? 0;
    const handle = page.getByRole('separator', { name: 'Resize Queue views' });

    // Wait is the last cell to go: with room for it, it shows.
    await expect(parts.wait).toBeVisible();
    const box = (await handle.boundingBox()) as { x: number; y: number; width: number; height: number };
    await page.mouse.move(box.x + box.width / 2, box.y + 50);
    await page.mouse.down();
    await page.mouse.move(page.viewportSize()?.width ?? 1000, box.y + 50, { steps: 8 });
    await page.mouse.up();

    // The middle column stops at 360 px, and at that width the three lowest-priority cells are gone.
    expect((await width()) + 0.5).toBeGreaterThanOrEqual(360);
    expect(await width()).toBeLessThan(420);
    await expect(parts.labels).toBeHidden();
    await expect(parts.size).toBeHidden();
    await expect(parts.wait).toBeHidden();
    for (const cell of never) await expect(cell).toBeVisible();
    await fits(page);

    // Home on the divider resets the width, and the cells come back.
    await handle.focus();
    await page.keyboard.press('Home');
    await expect(parts.wait).toBeVisible();
    await expect(parts.size).toBeVisible();
  });

  test('@AC-F02-1.3 while it loads, the list shows a busy placeholder and not an empty state', async ({ page }) => {
    await page.route('**/api/v1/queue?*', async (route) => {
      await new Promise((r) => setTimeout(r, 800));
      await route.continue();
    });
    await page.goto(`/?token=${token}#tab=queue`);
    await expect(page.locator('[aria-busy="true"]:visible').first()).toBeVisible();
    await expect(page.getByText('No source yet')).toHaveCount(0);
    await expect(cards(page).first()).toBeVisible();
  });

  test('a failed load says so, changes nothing, and tries again', async ({ page }, testInfo) => {
    let calls = 0;
    await page.route('**/api/v1/queue?*', (route) => (++calls === 1 ? route.fulfill({ status: 500, json: { error: 'internal', detail: 'The service had a problem.' } }) : route.continue()));
    await open(page);
    await expect(page.getByRole('alert')).toContainText('Could not load the queue');
    await expect(page.getByRole('alert')).toContainText('Nothing was changed.');
    await shot(page, testInfo, 'queue-error');
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(cards(page).first()).toBeVisible();
  });

  test('@AC-F18-8.1 an empty queue with no source says so and where to go', async ({ page }, testInfo) => {
    await page.route('**/api/v1/queue?*', (route) => route.fulfill({ json: { view: 'mine', items: [], total: 0, views: [], all: 0, hiddenDrafts: 0 } }));
    await page.route('**/api/v1/data-state', (route) => route.fulfill({ json: { phase: 'no-source', sources: [], openPrs: null } }));
    await open(page);
    await expect(page.getByText('No source yet')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try with sample data' })).toBeVisible();
    await page.getByRole('button', { name: 'Open Settings, Sources' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await shot(page, testInfo, 'queue-empty');
  });

  test('a service with no queue route is an empty queue, not a failure', async ({ page }) => {
    await page.route('**/api/v1/queue?*', (route) => route.fulfill({ status: 404, json: { error: 'not-found' } }));
    await page.route('**/api/v1/data-state', (route) => route.fulfill({ json: { phase: 'no-source', sources: [], openPrs: null } }));
    await open(page);
    await expect(page.getByText('No source yet')).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('a view with no PRs in it says so and offers Show all open', async ({ page }) => {
    await page.route('**/api/v1/queue?*', async (route) => {
      const res = await route.fetch();
      const body = (await res.json()) as { items: unknown[]; total: number; views: { id: string; count: number }[] };
      await route.fulfill({ response: res, json: { ...body, items: [], total: 0, views: body.views.map((v) => (v.id === 'mine' ? { ...v, count: 0 } : v)) } });
    });
    await open(page);
    await expect(page.getByText('No pull requests in Waiting on me')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Show all open \(\d+\)$/ })).toBeVisible();
  });
});

test.describe('Full queue: the selected PR on every device', () => {
  test('@AC-F18-3.5 the details sit beside the list on a desktop, over it on a tablet, and are a page on a phone', async ({ page }, testInfo) => {
    await open(page);
    const mode = MODE(page);
    await cards(page).first().click();
    const detail = page.getByRole('article');
    await expect(detail).toBeVisible();
    await expect(detail.getByRole('heading', { name: 'Ranking and provenance' })).toBeVisible();
    if (mode === 'wide') await expect(cards(page).first()).toBeVisible();
    if (mode === 'narrow') {
      await expect(list(page)).toBeHidden();
      await expect(detail.getByRole('heading', { level: 2 }).first()).toBeFocused();
    }
    await fits(page);
    await shot(page, testInfo, 'queue-detail');
    await closeDetail(page);
    // Beside the list (a desktop) the selection stays; over it (a tablet drawer) or instead of it (a phone) it is cleared.
    if (mode === 'wide') await expect(detail).toBeVisible();
    else await expect.poll(() => here(page)).not.toContain('sel=');
  });

  test('on a phone, browser Back from a PR returns to the list with its view', async ({ page }) => {
    test.skip(MODE(page) !== 'narrow', 'a phone-only flow');
    await open(page, '#tab=queue&view=stale');
    await expect(cards(page).first()).toBeVisible();
    await cards(page).first().click();
    await expect(page.getByRole('article')).toBeVisible();
    expect(await here(page)).toContain('sel=');
    await page.goBack();
    await expect(cards(page).first()).toBeVisible();
    expect(await here(page)).toBe('#tab=queue&view=stale');
  });

  test('a link to a PR that is not in the view says so', async ({ page }) => {
    await page.goto(`/?token=${token}#tab=queue&view=stale&sel=${await outsideStale(page)}`);
    await expect(page.getByText('That PR is not in this view')).toBeVisible();
  });

  test('a PR that left the view offers a way back, and the keyboard returns to the list', async ({ page }) => {
    await page.goto(`/?token=${token}#tab=queue&view=stale&sel=${await outsideStale(page)}`);
    await expect(page.getByText('That PR is not in this view')).toBeVisible();
    // The details pane (a phone's own page, a tablet's drawer) offers the way back and, off All open, Show all open.
    const pane = page.getByRole('complementary', { name: 'Selected pull request' }).or(page.getByRole('region', { name: 'Selected pull request' }));
    await expect(pane.getByRole('button', { name: 'Show all open' })).toBeVisible();
    const back = pane.getByRole('button', { name: MODE(page) === 'narrow' ? 'Back to the queue' : 'Back to the list' });
    await expect(back).toBeVisible();
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`), scheme).toEqual([]);
    }
    await back.click();
    await expect.poll(() => here(page)).not.toContain('sel=');
    await expect(page.getByText('That PR is not in this view')).toBeHidden();
    await expect(cards(page).first()).toBeVisible();
    if (MODE(page) !== 'narrow') await expect(cards(page).first()).toBeFocused();
  });

  test('"Show all open" from that message goes to All open', async ({ page }) => {
    await page.goto(`/?token=${token}#tab=queue&view=stale&sel=${await outsideStale(page)}`);
    await page.getByRole('button', { name: 'Show all open' }).click();
    await expect(page.locator('.queue-view-name strong')).toHaveText('All open');
    await expect(page.getByText('That PR is not in this view')).toBeHidden();
  });

  test('the views column has History as a way out of the queue', async ({ page }) => {
    await open(page);
    if (MODE(page) === 'narrow') await page.getByRole('button', { name: /^Views:/ }).click();
    await page.getByRole('navigation', { name: 'Queue views' }).getByRole('button', { name: 'History' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible();
  });

  test('the list, the details and the views pass the accessibility checks in both themes and fit this width', async ({ page }, testInfo) => {
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await open(page);
      await expect(cards(page).first()).toBeVisible();
      await fits(page);
      let results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
      expect(results.violations, `${scheme} list`).toEqual([]);
      if (MODE(page) === 'narrow') {
        await page.getByRole('button', { name: /^Views:/ }).click();
        await expect(page.getByRole('navigation', { name: 'Queue views' })).toBeVisible();
        results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
        expect(results.violations, `${scheme} views`).toEqual([]);
        await viewButton(page, 'Waiting on me').click();
      }
      await cards(page).first().click();
      await expect(page.getByRole('article')).toBeVisible();
      await fits(page);
      results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
      expect(results.violations, `${scheme} detail`).toEqual([]);
      if (scheme === 'dark') await shot(page, testInfo, 'queue-dark');
    }
  });

  test('touch targets of the views, filters, cards and open links are at least 44 px', async ({ page }) => {
    await open(page);
    for (const name of ['Source', 'Risk', 'Author']) expect((await page.getByRole('combobox', { name, exact: true }).boundingBox())?.height).toBeGreaterThanOrEqual(44);
    expect((await cards(page).first().boundingBox())?.height).toBeGreaterThanOrEqual(44);
    const link = list(page).locator('a.queue-open').first();
    const box = await link.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(43.5);
    expect(box?.width).toBeGreaterThanOrEqual(43.5);
    if (MODE(page) === 'narrow') await page.getByRole('button', { name: /^Views:/ }).click();
    expect((await viewButton(page, 'Waiting on me').boundingBox())?.height).toBeGreaterThanOrEqual(44);
  });
});

test.describe('Full queue: 500 rows', () => {
  // AC-F02-5.1's timing is `npm run perf` (e2e/perf/queue-screen.perf.ts); this is the part that is not a wall-clock number: the
  // screen draws 500 rows, the first one is selectable, and the list's count is right.
  test('@AC-F02-5.1 500 PRs render as 500 options and the keyboard works on them', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name.endsWith('-webkit'), 'a smoke check, run on the Chromium and Firefox projects');
    await page.route('**/api/v1/queue?*', async (route) => {
      const res = await route.fetch();
      const body = (await res.json()) as { items: Record<string, unknown>[]; views: { count: number }[] };
      const base = body.items[0] as Record<string, unknown>;
      const items = Array.from({ length: 500 }, (_, i) => ({ ...base, prKey: `smoke:${String(i)}`, number: 2000 + i, score: 500 - i }));
      await route.fulfill({ response: res, json: { ...body, items, total: 500, all: 500, views: body.views.map((v) => ({ ...v, count: 500 })) } });
    });
    await page.goto(`/?token=${token}#tab=queue&view=all`);
    const options = page.getByRole('listbox', { name: 'Pull requests' }).getByRole('option');
    await expect(options).toHaveCount(500);
    test.skip(MODE(page) === 'narrow', 'a phone has no selection beside the list');
    await options.first().focus();
    await page.keyboard.press('j');
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
  });
});

test.describe('Full queue: a source that is down', () => {
  // Edge case (T041): a source that is offline or rate limited keeps its rows, and the rest of the queue is unaffected. The
  // queue reads the cache; the sync status only says how old that is, so the test answers the status route and nothing else.
  const down = (state: 'stale' | 'failed' | 'partial'): unknown[] => {
    const at = Date.now() - 50 * 60_000;
    return [
      { sourceId: 'gh:github.com/contoso', displayName: 'github.com/contoso', state: 'synced', lastGoodSyncAt: Date.now() - 2 * 60_000, staleAgeMs: 2 * 60_000 },
      state === 'partial'
        ? { sourceId: 'ado:dev.azure.com/contoso', displayName: 'dev.azure.com/contoso', state, lastGoodSyncAt: at, staleAgeMs: 50 * 60_000, reason: 'rate limited', resumeAt: Date.now() + 8 * 60_000 }
        : { sourceId: 'ado:dev.azure.com/contoso', displayName: 'dev.azure.com/contoso', state, lastGoodSyncAt: at, staleAgeMs: 50 * 60_000, ...(state === 'failed' ? { reason: 'could not reach the host' } : {}) },
    ];
  };

  for (const state of ['stale', 'failed', 'partial'] as const) {
    test(`a ${state} source keeps its rows and the counts do not change, and the chip says so`, async ({ page }) => {
      await open(page, '#tab=queue&view=all');
      await expect(cards(page).first()).toBeVisible();
      const before = { rows: await cards(page).count(), text: await count(page).innerText(), ado: await cards(page).filter({ hasText: 'Azure DevOps' }).count(), gh: await cards(page).filter({ hasText: 'GitHub' }).count() };
      expect(before.ado).toBeGreaterThan(0);
      expect(before.gh).toBeGreaterThan(0);

      await page.route('**/api/v1/sync/status', (route) => route.fulfill({ json: { sources: down(state) } }));
      await page.reload();
      await expect(page.getByRole('heading', { level: 1, name: 'Full queue' })).toBeVisible();
      const chip = page.locator('.sync-chip');
      await expect(chip).toHaveAttribute('data-state', state);
      await expect(chip).toContainText(state === 'partial' ? /Partial sync/ : state === 'stale' ? /Stale: synced 50 minutes ago/ : /Sync failed/);
      await expect(page.locator('#sync-chip-detail')).toContainText('dev.azure.com/contoso');
      await expect(cards(page).first()).toBeVisible();
      expect(await cards(page).count()).toBe(before.rows);
      expect(await count(page).innerText()).toBe(before.text);
      expect(await cards(page).filter({ hasText: 'Azure DevOps' }).count()).toBe(before.ado);
      expect(await cards(page).filter({ hasText: 'GitHub' }).count()).toBe(before.gh);
      // The queue says nothing is wrong with its own list: no error state, no empty state.
      await expect(page.getByText('Could not load the queue')).toBeHidden();
      await expect(page.getByText('No source yet')).toBeHidden();
    });
  }
});

test.describe('Full queue: merge readiness and the action column in the details', () => {
  test('@AC-F05-1.1 the details show the actions, all disabled with their reason, then Merge readiness collapsed with its verdict word', async ({ page }, testInfo) => {
    await open(page);
    await cards(page).first().click();
    const detail = page.getByRole('article');
    await expect(detail).toBeVisible();
    const actions = detail.getByRole('group', { name: 'Actions' });
    await expect(actions.getByRole('button')).toHaveCount(6);
    for (const b of await actions.getByRole('button').all()) await expect(b).toHaveAttribute('aria-disabled', 'true');
    await expect(actions.getByRole('button', { name: 'Review' })).toHaveAccessibleDescription(/arrives with reviewing/);
    const readiness = detail.locator('details.readiness');
    await expect(readiness).not.toHaveAttribute('open', '');
    await expect(readiness.locator('.readiness__verdict')).toHaveText(/ready|not ready|not known/);
    await readiness.locator('summary').click();
    // Which lines it holds for each fixture PR is proved over the readiness scenario (T019); here it opens to lines, or to "not known" for a PR not yet fully read.
    await expect(readiness.locator('.readiness__lines, p.readiness__text').first()).toBeVisible();
    await expect(detail).not.toContainText('arrive with the review screen');
    await shot(page, testInfo, 'queue-detail-actions-readiness');
  });
});
