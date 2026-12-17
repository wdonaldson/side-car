import { type ChildProcess, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { shot } from '../support/shots.js';

// @AC-F17-1.1 (F17 T018): the queue follows the live channel. The real service and worker over the mock's `fast-path` scenario; a
// criterion is changed through the criteria API with the page open, and the view's name, its version and its count change with no
// reload, at the three widths (phone, tablet and desktop are the section's projects). Everything is fictional.
test.use({ reducedMotion: 'reduce' });

const repo = fileURLToPath(new URL('../../', import.meta.url));
const LAUNCH = 'e2e-views-criteria-launch-token';

let stack: ChildProcess;
let url: string;

test.beforeEach(async () => {
  stack = spawn(process.execPath, ['--import', 'tsx', 'server/test/support/real-stack.ts'], { cwd: repo, env: { ...process.env, PRDASH_TOKEN: LAUNCH, PRDASH_REAL_STACK_SCENARIO: 'fast-path', FORCE_COLOR: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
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

test.afterEach(async () => {
  if (stack.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    stack.once('exit', () => resolve());
    stack.kill('SIGTERM');
    setTimeout(() => stack.kill('SIGKILL'), 10_000).unref();
  });
});

test.describe('The queue follows the criteria', () => {
  test('@AC-F17-1.1 a changed view criterion changes the view header and the count with no reload', async ({ page }, testInfo) => {
    await page.goto(`${url}#tab=queue&view=fast`);
    const name = page.locator('.queue-view-name');
    await expect(name.locator('strong')).toHaveText('Low-risk fast path');
    await expect(page.getByTestId('queue-count')).toHaveText('2 PRs');
    await page.evaluate(() => ((window as unknown as { __kept: number }).__kept = 1));
    // The version in force is the built-in's plus every edit made to it, so one edit raises it by one.
    const versionOf = async (): Promise<number> => Number(/\d+/.exec((await name.getByRole('link').textContent()) ?? '')?.[0]);
    const before = await versionOf();
    await shot(page, testInfo, 'AC-F17-1.1', 'views-criteria-before');

    // The fast-path rule's line cap goes from 300 to 33: the 35-line docs PR leaves the view; the header still names the same view criterion.
    const saved = await page.evaluate(async () => {
      const get = async (path: string) => (await (await fetch(`/api/v1${path}`)).json()) as Record<string, any>;
      const post = async (path: string, body: unknown) => (await (await fetch(`/api/v1${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()) as Record<string, any>;
      const item = (await get('/criteria/item?id=fastpath.default&level=global&key=global'))['item'].criterion;
      const when = { all: item.when.all.map((c: any) => (c.fact === 'size.linesChanged' ? { ...c, value: 33 } : c)) };
      return post('/criteria/save', { criterion: { ...item, when }, scope: { level: 'global', key: 'global' }, fromVersion: 0 });
    });
    expect(saved['ok']).toBe(true);
    await expect(page.getByTestId('queue-count')).toHaveText('1 PR');
    await expect(page.getByRole('listbox', { name: 'Pull requests' }).getByRole('option')).toHaveCount(1);

    // The view's own criterion is renamed: the name and the version in the header change, and the link keeps pointing at it.
    const renamed = await page.evaluate(async () => {
      const get = async (path: string) => (await (await fetch(`/api/v1${path}`)).json()) as Record<string, any>;
      const post = async (path: string, body: unknown) => (await (await fetch(`/api/v1${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()) as Record<string, any>;
      const item = (await get('/criteria/item?id=view.low-risk-fast-path&level=global&key=global'))['item'].criterion;
      return post('/criteria/save', { criterion: { ...item, label: 'Quick wins' }, scope: { level: 'global', key: 'global' }, fromVersion: 0 });
    });
    expect(renamed['ok']).toBe(true);
    await expect(name.locator('strong')).toHaveText('Quick wins');
    const link = name.getByRole('link', { name: /Quick wins, criterion version/ });
    await expect(link).toHaveText(`Criterion version ${String(before + 1)}`);
    await expect(link).toHaveAttribute('href', '#tab=settings&scope=global&stab=criteria&crit=view.low-risk-fast-path');
    await expect(page.getByRole('navigation', { name: 'Queue views' }).or(page.getByRole('button', { name: /Views: Quick wins/ }))).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __kept?: number }).__kept)).toBe(1);
    await shot(page, testInfo, 'AC-F17-1.1', 'views-criteria-after');
  });

  test('@AC-F17-1.1 turning a view off removes it, and the screen falls back with no reload', async ({ page }) => {
    await page.goto(`${url}#tab=queue&view=stale`);
    await expect(page.locator('.queue-view-name strong')).toHaveText('Past p75 wait');
    await page.evaluate(() => ((window as unknown as { __kept: number }).__kept = 1));
    const off = await page.evaluate(async () => (await (await fetch('/api/v1/criteria/disable', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ criterionId: 'view.past-p75-wait', scope: { level: 'global', key: 'global' }, fromVersion: 0 }) })).json()) as { ok: boolean });
    expect(off.ok).toBe(true);
    await expect.poll(async () => page.evaluate(async () => ((await (await fetch('/api/v1/queue?view=all')).json()) as { views: { id: string }[] }).views.some((v) => v.id === 'stale'))).toBe(false);
    expect(await page.evaluate(() => (window as unknown as { __kept?: number }).__kept)).toBe(1);
  });
});
