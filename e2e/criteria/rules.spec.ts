import { expect, test, type Page } from '@playwright/test';
import { axeViolations } from '../support/a11y.js';
import { startRealStack, type RealStack } from '../support/real-stack.js';
import { shot } from '../support/shots.js';

// @AC-F17-1.1 @AC-F17-1.2 @AC-F17-1.3 (F17 T023): the rules as an admin uses them, against the real service and worker over the mock's
// `fast-path` scenario, at phone, tablet and desktop. A second page keeps the queue open all the while: what the first page changes in
// Settings reaches it with no reload. Everything is fictional.
test.use({ reducedMotion: 'reduce' });

const LAUNCH = 'e2e-criteria-rules-launch-token';
const FAST = 'fastpath.default';
const GLOBAL = { level: 'global', key: 'global' };
let stack: RealStack;

test.beforeEach(async () => {
  stack = await startRealStack('fast-path', LAUNCH);
});
test.afterEach(async () => {
  await stack.stop();
});

type Json = Record<string, unknown>;
/** One call to the service's API from an open page, which carries the session cookie. */
const call = (page: Page, method: 'GET' | 'POST', path: string, body?: unknown): Promise<Json> =>
  page.evaluate(
    async ([m, p, b]) => (await (await fetch(`/api/v1${String(p)}`, { method: String(m), ...(b === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }) })).json()) as Json,
    [method, path, body] as const,
  );
const itemOf = async (page: Page, id: string, scope = GLOBAL): Promise<{ criterion: Json & { when: { all: { fact: string }[] } }; latestVersion: number }> => {
  const found = (await call(page, 'GET', `/criteria/item?id=${id}&level=${scope.level}&key=${encodeURIComponent(scope.key)}`)) as { item: { criterion: never }; latestVersion: number };
  return { criterion: found.item.criterion, latestVersion: found.latestVersion };
};
const noSidewaysScroll = async (page: Page): Promise<void> => {
  const overflow = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    panel: Math.max(0, ...Array.from(document.querySelectorAll<HTMLElement>('.criteria-panel, .crit-editor, .crit-leaf__body')).map((el) => el.scrollWidth - el.clientWidth)),
  }));
  expect(overflow.page).toBeLessThanOrEqual(0);
  expect(overflow.panel).toBeLessThanOrEqual(0);
};

/** The queue, open on the fast path view in a second page of the same browser, so it is never reloaded. */
async function queueOpen(page: Page): Promise<Page> {
  const queue = await page.context().newPage();
  await queue.setViewportSize(page.viewportSize() ?? { width: 1440, height: 900 });
  await queue.goto(`${stack.url}#tab=queue&view=fast`);
  await expect(queue.getByTestId('queue-count')).toHaveText('2 PRs');
  await queue.evaluate(() => ((window as unknown as { __kept: number }).__kept = 1));
  return queue;
}
const neverReloaded = async (queue: Page): Promise<void> => {
  expect(await queue.evaluate(() => (window as unknown as { __kept?: number }).__kept)).toBe(1);
};

test.describe('The rules', () => {
  test('@AC-F17-1.1 @AC-F17-1.3 an edit moves the view and its count in the open queue, and restoring an earlier version makes it the newest', async ({ page }, testInfo) => {
    await page.goto(`${stack.url}#tab=settings&scope=global&stab=criteria&crit=${FAST}`);
    const queue = await queueOpen(page);
    // The cap is a literal in the rule before pack 2.1.0 and the `maxLines` parameter's default from it: either way, one field.
    const cap = page.getByLabel('Number (lines)').or(page.getByRole('group', { name: 'Parameter maxLines' }).getByLabel('Default'));
    const save = page.getByRole('button', { name: 'Save as next version' });
    await expect(cap).toHaveValue('300');

    // 1.1: the line cap goes from 300 to 33 and the 35-line docs PR leaves the view, in the page that was already open.
    await cap.fill('33');
    await shot(page, testInfo, 'AC-F17-1.1', 'rules-editor-edited');
    await save.click();
    await expect(page.getByText(/Saved as version 1\b/)).toBeVisible();
    await expect(queue.getByTestId('queue-count')).toHaveText('1 PR');
    await expect(queue.getByRole('listbox', { name: 'Pull requests' }).getByRole('option')).toHaveCount(1);
    await shot(page, testInfo, 'AC-F17-1.1', 'rules-editor-saved');
    await noSidewaysScroll(page);

    // A second edit, then the first one is restored from the history: the restore is the newest version and the queue follows it.
    await cap.fill('40');
    await save.click();
    await expect(page.getByText(/Saved as version 2\b/)).toBeVisible();
    await expect(queue.getByTestId('queue-count')).toHaveText('2 PRs');
    await page.getByRole('button', { name: 'Show history' }).click();
    await page.getByRole('button', { name: 'Restore version 1' }).click();
    await expect(page.getByText(/Restored version 1 as version 3\b/)).toBeVisible();
    await expect(cap).toHaveValue('33');
    await expect(queue.getByTestId('queue-count')).toHaveText('1 PR');
    const versions = ((await call(page, 'GET', `/criteria/versions?id=${FAST}&level=global&key=global`))['versions'] as { version: number; action: string; restoredFrom: number | null }[]).map((v) => [v.version, v.action, v.restoredFrom]);
    expect(versions).toEqual([[3, 'restore', 1], [2, 'save', null], [1, 'save', null]]);
    await shot(page, testInfo, 'AC-F17-1.3', 'rules-history-restored');
    expect(await axeViolations(page, { within: '.criteria-panel' }), 'axe (WCAG 2.2 AA)').toEqual([]);
    await neverReloaded(queue);
  });

  test('@AC-F17-1.2 an override of one repository moves that repository\'s PRs only, and Reset puts them back', async ({ page }, testInfo) => {
    await page.goto(`${stack.url}#tab=settings&scope=global&stab=criteria`);
    const queue = await queueOpen(page);
    const prKey = ((await call(page, 'GET', '/queue?view=all&limit=100'))['items'] as { prKey: string }[])[0]?.prKey as string;
    const repo = { level: 'repo', key: prKey.replace(/#\d+$/, '') };
    const elsewhere = { level: 'repo', key: `${repo.key}-other` };

    // Global: the fast path's line cap becomes a parameter, so a scope can change its value (the built-in rule has none).
    const base = (await itemOf(page, FAST)).criterion;
    const when = { ...base.when, all: base.when.all.map((c) => (c.fact === 'size.linesChanged' ? { ...c, value: { param: 'maxLines' } } : c)) };
    const declared = await call(page, 'POST', '/criteria/save', { criterion: { ...base, when, params: { ...(base.params ?? {}), maxLines: { type: 'integer', default: 300, min: 1, max: 5000 } } }, scope: GLOBAL, fromVersion: 0 });
    expect(declared['ok'], JSON.stringify(declared)).toBe(true);
    await expect(queue.getByTestId('queue-count')).toHaveText('2 PRs');

    // A repository that has no PR in the queue overrides it first: nothing moves.
    const mine = (await itemOf(page, FAST, elsewhere)).criterion as unknown as Json & { params: { maxLines: Json } };
    const other = await call(page, 'POST', '/criteria/save', { criterion: { ...mine, params: { ...mine.params, maxLines: { ...mine.params.maxLines, default: 1 } } }, scope: elsewhere, fromVersion: 0 });
    expect(other['ok'], JSON.stringify(other)).toBe(true);
    await expect(queue.getByTestId('queue-count')).toHaveText('2 PRs');

    // The panel opens the scope from its address, says which criteria are overridden where, and the override is made in the form.
    await page.goto(`${stack.url}#tab=settings&scope=${encodeURIComponent(`repo:${repo.key}`)}&stab=criteria`);
    await expect(page.getByRole('region', { name: 'Scope' })).toContainText(`Repo ${repo.key}`);
    await expect(page.getByRole('region', { name: 'Scope' })).toContainText('has no overrides of its own');
    await expect(page.getByRole('listitem', { name: 'Low-risk fast path' }).last().getByText('Overridden at 1 scope')).toBeVisible();
    await shot(page, testInfo, 'AC-F17-1.2', 'rules-scope-before');
    await page.getByRole('button', { name: `Override Low-risk fast path`, exact: true }).last().click();
    await expect(page.getByRole('heading', { level: 3, name: /^Override Low-risk fast path/ })).toBeVisible();
    await expect(page.getByText('Not overridden here', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Name', { exact: true })).toBeDisabled();
    const cap = page.getByRole('group', { name: 'Parameter maxLines' }).getByLabel('Default');
    await expect(cap).toHaveValue('300');
    await cap.fill('33');
    await shot(page, testInfo, 'AC-F17-1.2', 'rules-override-edited');
    await page.getByRole('button', { name: 'Save override as next version' }).click();
    await expect(page.getByText(/Saved as version 1 of the override/)).toBeVisible();
    await expect(page.getByText('Overridden here', { exact: true })).toBeVisible();

    // Only that repository's PRs moved: the 35-line one left, the 31-line one stayed, in the queue that was never reloaded.
    await expect(queue.getByTestId('queue-count')).toHaveText('1 PR');
    await shot(page, testInfo, 'AC-F17-1.2', 'rules-override-saved');
    await noSidewaysScroll(page);
    expect(await axeViolations(page, { within: '.criteria-panel' }), 'axe (WCAG 2.2 AA)').toEqual([]);

    // The list route carries the counts the Settings tree will show beside each scope.
    const list = (await call(page, 'GET', '/criteria')) as { overrideCount: number; overrideScopes: { level: string; key: string; count: number }[] };
    expect(list.overrideCount).toBe(0);
    expect(list.overrideScopes).toEqual(expect.arrayContaining([{ ...repo, count: 1 }, { ...elsewhere, count: 1 }]));
    expect(list.overrideScopes).toHaveLength(2);
    const here = (await call(page, 'GET', `/criteria?level=repo&key=${encodeURIComponent(repo.key)}`)) as { overrideCount: number };
    expect(here.overrideCount).toBe(1);

    // Reset asks first, then the repository follows Global again and its PR is back.
    await page.getByRole('button', { name: /^Reset to / }).click();
    await page.getByRole('dialog', { name: 'Reset the override' }).getByRole('button', { name: 'Reset override' }).click();
    await expect(page.getByText(/^Reset: /)).toBeVisible();
    await expect(page.getByText('Not overridden here', { exact: true })).toBeVisible();
    await expect(queue.getByTestId('queue-count')).toHaveText('2 PRs');
    await neverReloaded(queue);
  });
});
