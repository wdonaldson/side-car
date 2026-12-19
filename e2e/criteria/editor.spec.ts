import { expect, test, type Page } from '@playwright/test';
import { axeViolations, labelProblems } from '../support/a11y.js';
import { startRealStack, type RealStack } from '../support/real-stack.js';
import { shot } from '../support/shots.js';

// @AC-F17-1.1 (F17 T020): the criteria editor against the real service and worker over the mock's `fast-path` scenario, at phone, tablet
// and desktop (the section's projects). A criterion is opened from the list and from the link the queue's header carries, edited in the
// form, saved as the next version, and the queue's view follows with no reload. Everything is fictional.
test.use({ reducedMotion: 'reduce' });

const LAUNCH = 'e2e-criteria-editor-launch-token';
let stack: RealStack;

test.beforeEach(async () => {
  stack = await startRealStack('fast-path', LAUNCH);
});
test.afterEach(async () => {
  await stack.stop();
});

type Json = Record<string, unknown>;
/** One read of the service's API from the open page, which carries the session cookie. */
const read = (page: Page, path: string): Promise<Json> => page.evaluate(async (p) => (await (await fetch(`/api/v1${p}`)).json()) as Json, path);
const itemOf = async (page: Page, id: string): Promise<Json> => ((await read(page, `/criteria/item?id=${id}&level=global&key=global`))['item'] as { criterion: Json }).criterion;

const open = async (page: Page, crit: string): Promise<void> => {
  await page.goto(`${stack.url}#tab=settings&scope=global&stab=criteria&crit=${crit}`);
};
const noSidewaysScroll = async (page: Page): Promise<void> => {
  const overflow = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    panel: Math.max(0, ...Array.from(document.querySelectorAll<HTMLElement>('.criteria-panel, .crit-editor, .crit-leaf__body')).map((el) => el.scrollWidth - el.clientWidth)),
  }));
  expect(overflow.page).toBeLessThanOrEqual(0);
  expect(overflow.panel).toBeLessThanOrEqual(0);
};

test.describe('The criteria editor', () => {
  test('@AC-F17-1.1 the link in the queue header opens that criterion in the editor, which fits the width and is accessible', async ({ page }, testInfo) => {
    await page.goto(`${stack.url}#tab=queue&view=fast`);
    const link = page.locator('.queue-view-name').getByRole('link');
    await link.click();
    const title = page.getByRole('heading', { level: 3, name: 'Edit Low-risk fast path' });
    await expect(title).toBeVisible();
    await expect(title).toBeFocused();
    await expect(page).toHaveURL(/#tab=settings&scope=global&stab=criteria&crit=view\.low-risk-fast-path$/);
    await expect(page.getByRole('group', { name: 'Condition 1' }).getByLabel('Fact')).toHaveValue('fastPath.eligible');
    await noSidewaysScroll(page);
    await shot(page, testInfo, 'AC-F17-1.1', 'criteria-editor-opened');
    expect(await axeViolations(page, { within: '.criteria-panel' }), 'axe (WCAG 2.2 AA)').toEqual([]);
    expect(await labelProblems(page, { within: '.criteria-panel' }), 'accessible names').toEqual([]);
  });

  test('@AC-F17-1.1 the whole edit, rename and save, can be done from the keyboard alone', async ({ page }) => {
    await open(page, 'view.past-p75-wait');
    const title = page.getByRole('heading', { level: 3, name: 'Edit Past p75 wait' });
    await expect(title).toBeFocused();
    // The first Tab from the heading reaches the name; the path to Save is Tab only, in reading order.
    await page.keyboard.press('Tab');
    const name = page.getByRole('textbox', { name: 'Name', exact: true });
    await expect(name).toBeFocused();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Waiting past p75');
    const save = page.getByRole('button', { name: 'Save as next version' });
    for (let i = 0; i < 30 && !(await save.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
    await expect(save).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByText(/Saved as version \d+/)).toBeVisible();
    // Back to the list by keyboard, and the list shows the new name.
    await page.getByRole('button', { name: 'Back to the list' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('listitem', { name: 'Waiting past p75', exact: true })).toBeVisible();
  });

  test('@AC-F17-1.1 changing the fast-path line cap in the form and saving moves the view and its count with no reload', async ({ page }, testInfo) => {
    await page.goto(`${stack.url}#tab=queue&view=fast`);
    await expect(page.getByTestId('queue-count')).toHaveText('2 PRs');
    await page.evaluate(() => ((window as unknown as { __kept: number }).__kept = 1));
    // The editor opens from the list: the fast-path rule is its own criterion, behind the view.
    await page.goto(`${stack.url}#tab=settings&scope=global&stab=criteria`);
    await page.getByRole('button', { name: 'Edit Low-risk fast path', exact: true }).last().click();
    await expect(page.getByRole('heading', { level: 3, name: /^Edit / })).toBeVisible();
    // The cap is the fast path's `maxLines` parameter (pack 2.1.0): its default is what the form changes.
    const cap = page.getByRole('group', { name: 'Parameter maxLines' }).getByLabel('Default');
    await expect(cap).toHaveValue('300');
    await cap.fill('33');
    await shot(page, testInfo, 'AC-F17-1.1', 'criteria-editor-edited');
    await page.getByRole('button', { name: 'Save as next version' }).click();
    await expect(page.getByText(/Saved as version \d+/)).toBeVisible();
    await shot(page, testInfo, 'AC-F17-1.1', 'criteria-editor-saved');
    // The queue follows: the 35-line docs PR leaves the view.
    await page.goto(`${stack.url}#tab=queue&view=fast`);
    await expect(page.getByTestId('queue-count')).toHaveText('1 PR');
  });

  test('@AC-F17-1.1 a platform view opens read only, with Save disabled and the reason given', async ({ page }) => {
    await open(page, 'view.github');
    await expect(page.getByRole('heading', { level: 3, name: 'View GitHub' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toBeDisabled();
    const saveButton = page.getByRole('button', { name: 'Save as next version' });
    await expect(saveButton).toHaveAttribute('aria-disabled', 'true');
    await expect(saveButton).toHaveAccessibleDescription(/platform view/);
    await noSidewaysScroll(page);
  });

  test('@AC-F17-1.1 an id that is not a criterion says so and offers the way back', async ({ page }) => {
    await open(page, 'view.nope');
    await expect(page.getByRole('alert')).toContainText('There is no criterion view.nope');
    await page.getByRole('button', { name: 'Back to the list' }).click();
    await expect(page.getByRole('listitem', { name: 'GitHub', exact: true })).toBeVisible();
  });

  test('@AC-F17-1.1 adds a condition to a group and removes another, and the service holds the new rule', async ({ page }, testInfo) => {
    await open(page, 'view.my-prs-needing-action');
    await expect(page.getByRole('heading', { level: 3, name: 'Edit My PRs needing action' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Group 1: all of these' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Group 2: any of these' })).toBeVisible();
    // Add to the inner "any" group (on a phone its menu is a sheet, on the wider screens a popover).
    await page.locator('li.crit-group[data-kind="any"]').getByRole('button', { name: 'Add a condition' }).click();
    const added = page.getByRole('group', { name: 'Condition 5' });
    await added.getByLabel('Fact').selectOption('isDraft');
    await expect(added.getByLabel('Value')).toHaveValue('yes');
    await added.getByLabel('Value').selectOption('no');
    // Remove the first of the inner conditions through its menu.
    await page.getByRole('button', { name: 'Actions for Condition 2' }).click();
    await page.getByRole('menuitem', { name: 'Remove', exact: true }).or(page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true })).click();
    await shot(page, testInfo, 'AC-F17-1.1', 'criteria-editor-groups');
    expect(await axeViolations(page, { within: '.criteria-panel' }), 'axe (WCAG 2.2 AA)').toEqual([]);
    await page.getByRole('button', { name: 'Save as next version' }).click();
    await expect(page.getByText(/Saved as version \d+/)).toBeVisible();
    const when = (await itemOf(page, 'view.my-prs-needing-action'))['when'] as { all: [unknown, { any: { fact: string; value: unknown }[] }] };
    expect(when.all[1].any.map((c) => c.fact)).toEqual(['readiness.conflict', 'checks.required', 'isDraft']);
    expect(when.all[1].any[2]?.value).toBe(false);
    await noSidewaysScroll(page);
  });

  test('@AC-F17-1.1 changes a parameter default, and the service refuses one below its limit, naming it under the parameter', async ({ page }, testInfo) => {
    await open(page, 'urgency.blocks-other-prs');
    const blocked = page.getByRole('group', { name: 'Parameter blocked' });
    await expect(blocked.getByLabel('Default')).toHaveValue('1');
    await blocked.getByLabel('Default').fill('0');
    await page.getByRole('button', { name: 'Save as next version' }).click();
    await expect(blocked.getByText(/below min 1/)).toBeVisible();
    await expect(page.getByRole('alert')).toContainText('Not saved');
    await shot(page, testInfo, 'AC-F17-1.1', 'criteria-editor-param-refused');
    await blocked.getByLabel('Default').fill('2');
    await page.getByRole('button', { name: 'Save as next version' }).click();
    await expect(page.getByText(/Saved as version \d+/)).toBeVisible();
    const params = (await itemOf(page, 'urgency.blocks-other-prs'))['params'] as { blocked: { default: number } };
    expect(params.blocked.default).toBe(2);
    await noSidewaysScroll(page);
  });

  test('@AC-F17-1.1 a save the floors refuse is listed with the floor named, and nothing is changed', async ({ page }, testInfo) => {
    await open(page, 'fastpath.default');
    await expect(page.getByRole('heading', { level: 3, name: /^Edit / })).toBeVisible();
    const before = (await itemOf(page, 'fastpath.default'))['version'];
    await page.locator('li.crit-group[data-kind="all"]').getByRole('button', { name: 'Add a condition' }).first().click();
    const added = page.getByRole('group', { name: /^Condition 7$/ });
    // The catalogue names the fact's owner and says it is advisory; the fast-path floor refuses it on save.
    await added.getByLabel('Fact').selectOption('ai.highestSeverity');
    await expect(added.getByText('AI, advisory')).toBeVisible();
    await added.getByLabel('Value').selectOption('low');
    await page.getByRole('button', { name: 'Save as next version' }).click();
    await expect(page.getByRole('alert').first()).toContainText('Not saved');
    // The service reports it against the whole condition, so it sits under the top group.
    const top = page.locator('li.crit-group').first();
    await expect(top.getByText(/a fast-path criterion may not use the ai fact "ai\.highestSeverity"/).first()).toBeVisible();
    // The floor is named, in words once the service lists it (T046), by its id until then.
    await expect(top.getByText(/Floor: (ai-quarantine|AI findings never)/).first()).toBeVisible();
    await shot(page, testInfo, 'AC-F17-1.1', 'criteria-editor-floor-refused');
    expect((await itemOf(page, 'fastpath.default'))['version']).toBe(before);
    await noSidewaysScroll(page);
  });

  test('@AC-F17-1.1 a second window that saves first is not overwritten: the first is refused with the newer version shown', async ({ page }, testInfo) => {
    await open(page, 'view.past-p75-wait');
    await expect(page.getByRole('heading', { level: 3, name: 'Edit Past p75 wait' })).toBeVisible();
    const mine = page.getByRole('textbox', { name: 'Name', exact: true });
    await mine.fill('Mine');
    // The other window: the same criterion saved through the API with a different name, from the version this editor started from.
    const other = await page.evaluate(async () => {
      const item = ((await (await fetch('/api/v1/criteria/item?id=view.past-p75-wait&level=global&key=global')).json()) as { item: { criterion: Record<string, unknown> }; latestVersion: number });
      const res = await fetch('/api/v1/criteria/save', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ criterion: { ...item.item.criterion, label: 'Theirs' }, scope: { level: 'global', key: 'global' }, fromVersion: item.latestVersion }) });
      return (await res.json()) as { ok: boolean; version?: number };
    });
    expect(other.ok).toBe(true);
    await page.getByRole('button', { name: 'Save as next version' }).click();
    await expect(page.getByText(/Version \d+ was saved in another window\./)).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: 'Nothing was overwritten.' })).toBeVisible();
    expect((await itemOf(page, 'view.past-p75-wait'))['label']).toBe('Theirs');
    await shot(page, testInfo, 'AC-F17-1.1', 'criteria-editor-two-windows');
    await noSidewaysScroll(page);
    await page.getByRole('button', { name: /^Load version \d+ and drop my edits$/ }).click();
    await expect(mine).toHaveValue('Theirs');
  });

  test('@AC-F17-2.2 the preview follows an edit before it is saved: who would leave and why, beside the form at 1440 and below it narrower', async ({ page }, testInfo) => {
    await open(page, 'fastpath.default');
    // A literal in the rule before pack 2.1.0, the `maxLines` parameter's default from it: either way, one field.
    const cap = page.getByLabel('Number (lines)').or(page.getByRole('group', { name: 'Parameter maxLines' }).getByLabel('Default'));
    await expect(cap).toHaveValue('300');
    const preview = page.getByRole('region', { name: 'Preview' });
    await expect(preview.getByText('Change a condition to see who would join or leave.')).toBeVisible();
    const before = (await itemOf(page, 'fastpath.default'))['version'];
    await cap.fill('33');
    await expect(preview.getByText(/Matches 1 of \d+ PRs?, it was 2\./)).toBeVisible();
    const leaves = preview.getByRole('region', { name: 'Would leave' });
    await expect(leaves).toBeVisible();
    await leaves.getByText(/^Why, for /).first().click();
    await expect(leaves.getByText(/Changed lines is below 33 \(it is 35\)/)).toBeVisible();
    // The reason a PR leaves is the condition and its value, as text, with a verdict.
    await expect(leaves.locator('.crit-trace__line[data-result="false"]', { hasText: 'Changed lines is below 33' })).toBeVisible();
    // Layout: side by side where there is room (the desktop project), below the form where there is not.
    const form = await page.getByRole('button', { name: 'Save as next version' }).boundingBox();
    const box = await preview.boundingBox();
    expect(form !== null && box !== null).toBe(true);
    if ((page.viewportSize()?.width ?? 0) >= 1200) {
      expect((box as { x: number }).x).toBeGreaterThan((form as { x: number }).x + (form as { width: number }).width);
    } else {
      expect((box as { y: number }).y).toBeGreaterThan((form as { y: number }).y);
    }
    expect(await axeViolations(page, { within: '.crit-preview' }), 'axe (WCAG 2.2 AA)').toEqual([]);
    await shot(page, testInfo, 'AC-F17-2.2', 'criteria-editor-preview');
    // Nothing was saved by looking.
    expect((await itemOf(page, 'fastpath.default'))['version']).toBe(before);
    await noSidewaysScroll(page);
    // A value left blank is not asked about.
    await cap.fill('');
    await expect(preview.getByText('Fill in every value to see the preview.')).toBeVisible();
  });

  test('@AC-F17-1.3 an old version opens beside the current one and Restore makes it the newest, and the queue follows', async ({ page }, testInfo) => {
    await open(page, 'fastpath.default');
    // A literal in the rule before pack 2.1.0, the `maxLines` parameter's default from it: either way, one field.
    const cap = page.getByLabel('Number (lines)').or(page.getByRole('group', { name: 'Parameter maxLines' }).getByLabel('Default'));
    const save = page.getByRole('button', { name: 'Save as next version' });
    await cap.fill('40');
    await save.click();
    await expect(page.getByText(/Saved as version 1\b/)).toBeVisible();
    await cap.fill('33');
    await save.click();
    await expect(page.getByText(/Saved as version 2\b/)).toBeVisible();
    await page.getByRole('button', { name: 'Show history' }).click();
    const list = page.getByRole('list', { name: 'Versions, newest first' });
    await expect(list.getByRole('group', { name: /^Version [12], saved, you, / })).toHaveCount(2);
    await page.getByRole('button', { name: 'Open version 1' }).click();
    const compare = page.getByRole('group', { name: 'Version 1 compared with the current version' });
    // The cap shows as the rule's own line before pack 2.1.0 and as the parameter's default from it: the number is what differs either way.
    await expect(compare.getByText(/Only in version 1: .*\b40\b/)).toBeVisible();
    await expect(compare.getByText(/Only in the current version: .*\b33\b/)).toBeVisible();
    expect(await axeViolations(page, { within: '.crit-history' }), 'axe (WCAG 2.2 AA)').toEqual([]);
    await shot(page, testInfo, 'AC-F17-1.3', 'criteria-history-compare');
    await page.getByRole('button', { name: 'Restore version 1' }).click();
    await expect(page.getByText(/Restored version 1 as version 3\b/)).toBeVisible();
    await expect(cap).toHaveValue('40');
    await expect(list.getByRole('group', { name: /^Version 3, restored from version 1, you, / })).toBeVisible();
    const versions = (await read(page, '/criteria/versions?id=fastpath.default&level=global&key=global'))['versions'] as { version: number; action: string; restoredFrom: number | null }[];
    expect(versions.map((v) => [v.version, v.action, v.restoredFrom])).toEqual([[3, 'restore', 1], [2, 'save', null], [1, 'save', null]]);
    await shot(page, testInfo, 'AC-F17-1.3', 'criteria-history-restored');
    await noSidewaysScroll(page);
    // The queue follows the restore: with the cap back at 40 the 35-line docs PR is in the fast path again.
    await page.goto(`${stack.url}#tab=queue&view=fast`);
    await expect(page.getByTestId('queue-count')).toHaveText('2 PRs');
  });
});
