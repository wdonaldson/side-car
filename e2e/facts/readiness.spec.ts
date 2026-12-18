import { type ChildProcess, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { axeViolations } from '../support/a11y.js';
import { shot } from '../support/shots.js';

// F05 T019 (AC-F05-1.1; SC-001, SC-002): the merge readiness checklist for each case of the readiness scenario, on the real service and worker
// with the mock GitHub as the platform (the Azure DevOps half is proved through the same service in `server/test/readiness-parity.test.ts`).
// Each PR's header says one word (ready, not ready, not known) and the first thing in the way; opened, its lines say what is met, what is
// not, and for an unknown line why it is not known. At three widths, with axe in both themes. Everything is fictional; the token is the mock's own.
test.use({ reducedMotion: 'reduce' });

const repo = fileURLToPath(new URL('../../', import.meta.url));
const LAUNCH = 'e2e-readiness-launch-token';
type Expected = { github: Record<string, { section: 'ready' | 'not-ready' | 'unknown'; case: number | string; note?: string }> };
const EXPECTED = JSON.parse(readFileSync(new URL('../../mocks/scenarios/readiness.expected.json', import.meta.url), 'utf8')) as Expected;
const WORD = { ready: 'ready', 'not-ready': 'not ready', unknown: 'not known' } as const;

let stack: ChildProcess;
let url: string;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  stack = spawn(process.execPath, ['--import', 'tsx', 'server/test/support/real-stack.ts'], {
    cwd: repo, env: { ...process.env, PRDASH_TOKEN: LAUNCH, PRDASH_REAL_STACK_SCENARIO: 'readiness', FORCE_COLOR: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  url = await new Promise<string>((resolve, reject) => {
    let out = '';
    stack.stdout?.on('data', (d: Buffer) => {
      out += d.toString();
      const line = out.split('\n').find((l) => l.startsWith('{'));
      if (line !== undefined) resolve((JSON.parse(line) as { url: string }).url);
    });
    stack.once('exit', (code) => reject(new Error(`the real stack stopped (${String(code)}) before it was ready`)));
    setTimeout(() => reject(new Error('the real stack did not start in 60 s')), 60_000).unref();
  });
});

test.afterAll(async () => {
  if (stack.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    stack.once('exit', () => resolve());
    stack.kill('SIGTERM');
    setTimeout(() => stack.kill('SIGKILL'), 10_000).unref();
  });
});

/** The queue's keys for the expected file's names (`contoso/rd-classic#1`), read from the service the page is signed in to. */
async function keys(page: Page): Promise<Map<string, string>> {
  await page.goto(`${url}#tab=queue&view=all`);
  await expect(page.getByRole('heading', { level: 1, name: 'Full queue' })).toBeVisible();
  const all = await page.evaluate(async () => {
    await fetch('/api/v1/queue/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ showDrafts: true }) });
    return ((await (await fetch('/api/v1/queue?view=all&limit=500')).json()) as { items: { prKey: string }[] }).items.map((i) => i.prKey);
  });
  return new Map(all.flatMap((k) => { const m = /(contoso\/[^#/]+)#(\d+)$/.exec(k); return m === null ? [] : [[`${m[1] ?? ''}#${m[2] ?? ''}`, k] as [string, string]]; }));
}

const open = async (page: Page, key: string) => {
  // A fresh load of the address, as a link to the PR opens it.
  await page.goto('about:blank');
  await page.goto(`${url}#tab=queue&view=all&sel=${encodeURIComponent(key)}`);
  const detail = page.getByRole('article');
  await expect(detail).toBeVisible();
  return detail.locator('details.readiness');
};

test.describe('Merge readiness on the readiness scenario', () => {
  test('@AC-F05-1.1 each case says its verdict word on the closed header, and, unless ready, the first thing in the way or why it is not known', async ({ page }) => {
    const known = await keys(page);
    for (const [name, want] of Object.entries(EXPECTED.github)) {
      const key = known.get(name);
      expect(key, `${name} is in the queue`).toBeDefined();
      const readiness = await open(page, key as string);
      await expect(readiness, name).not.toHaveAttribute('open', '');
      await expect(readiness.locator('.readiness__verdict'), name).toHaveText(WORD[want.section]);
      const first = readiness.locator('.readiness__first');
      if (want.section === 'ready') await expect(first, name).toHaveCount(0);
      else await expect(first, name).not.toHaveText('');
    }
  });

  test('@AC-F05-1.1 opened, the lines are in order; an unknown line says "not known" with its cause, and never reads as met', async ({ page }, testInfo) => {
    const known = await keys(page);
    // A case with an unknown line (hidden protection with a ruleset: the rules are only partly visible) and one with a blocker.
    const hidden = await open(page, known.get('contoso/rd-hidden#1') as string);
    await hidden.locator('summary').click();
    const lines = hidden.locator('.readiness__line');
    expect(await lines.locator('.readiness__label').allTextContents()).toEqual(expect.arrayContaining(['Required checks', 'Approvals']));
    const unknown = hidden.locator('.readiness__line[data-state="unknown"]');
    expect(await unknown.count()).toBeGreaterThan(0);
    for (const line of await unknown.all()) {
      await expect(line.locator('.readiness__head .readiness__state-word')).toHaveText('Not known');
      // The cause, in words, follows the line's text.
      await expect(line.locator('.readiness__text > .readiness__muted').first()).toContainText(/\S/);
    }
    await shot(page, testInfo, 'AC-F05-1.1', 'readiness-not-known', { fullPage: true });
    const failing = await open(page, known.get('contoso/rd-classic#2') as string);
    await failing.locator('summary').click();
    await expect(failing.locator('.readiness__line[data-state="not-met"]').first()).toBeVisible();
    await expect(failing.locator('.readiness__group[aria-label="Required"]')).toBeVisible();
    await shot(page, testInfo, 'AC-F05-1.1', 'readiness-not-ready', { fullPage: true });
    const ready = await open(page, known.get('contoso/rd-classic#1') as string);
    await ready.locator('summary').click();
    await expect(ready.locator('.readiness__line[data-state="unknown"]')).toHaveCount(0);
    await shot(page, testInfo, 'AC-F05-1.1', 'readiness-ready', { fullPage: true });
  });

  test('@AC-F05-1.1 a draft is not ready, whatever else is met; its line says so', async ({ page }) => {
    const known = await keys(page);
    const drafts = Object.entries(EXPECTED.github).filter(([, w]) => w.case === 10);
    expect(drafts.length).toBeGreaterThan(0);
    for (const [name] of drafts) {
      const readiness = await open(page, known.get(name) as string);
      await expect(readiness.locator('.readiness__verdict')).toHaveText('not ready');
      await readiness.locator('summary').click();
      await expect(readiness.locator('.readiness__line', { hasText: 'draft' }).first()).toBeVisible();
    }
  });

  test('the checklist, closed and open, fits this width and passes the accessibility checks in both themes', async ({ page }) => {
    const known = await keys(page);
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const name of ['contoso/rd-classic#2', 'contoso/rd-hidden#1', 'contoso/rd-classic#1']) {
        const readiness = await open(page, known.get(name) as string);
        expect(await axeViolations(page), `${scheme} ${name} closed`).toEqual([]);
        await readiness.locator('summary').click();
        await expect(readiness).toHaveAttribute('open', '');
        expect(await axeViolations(page), `${scheme} ${name} open`).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${scheme} ${name} fits`).toBeLessThanOrEqual(0);
        expect((await readiness.locator('summary').boundingBox())?.height).toBeGreaterThanOrEqual(43.5);
      }
    }
  });
});
