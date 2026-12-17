import { type ChildProcess, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { shot } from '../support/shots.js';

// @AC-F02-1.5 on the real service and worker with the mock GitHub (F02 T044): a draft is between its author and their CI, so the
// queue leaves drafts out by default and says how many; the switch "Show draft PRs" in Settings lists them with a Draft label,
// and turning it off again hides them. Fictional data; the token is the mock's own, read from a file.
test.use({ reducedMotion: 'reduce' });

const repo = fileURLToPath(new URL('../../', import.meta.url));
const LAUNCH = 'e2e-drafts-launch-token';

let stack: ChildProcess;
let url: string;

test.beforeEach(async () => {
  stack = spawn(process.execPath, ['--import', 'tsx', 'server/test/support/real-stack.ts'], { cwd: repo, env: { ...process.env, PRDASH_TOKEN: LAUNCH, FORCE_COLOR: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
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

test.describe('Draft PRs in the Full queue', () => {
  test('@AC-F02-1.5 are hidden by default with one line saying how many, and listed with a Draft label once the switch is on', async ({ page }, testInfo) => {
    await page.goto(`${url}#tab=queue&view=all`);
    await expect(page.getByRole('heading', { level: 1, name: 'Full queue' })).toBeVisible();
    const cards = page.getByRole('listbox', { name: 'Pull requests' }).getByRole('option');
    await expect(cards.first()).toBeVisible();
    const line = page.getByTestId('queue-hidden-drafts');
    await expect(line).toContainText(/draft PRs? hidden\. Turn on Show draft PRs in Settings/);
    const hiddenCount = Number(/^(\d+) draft/.exec((await line.textContent()) ?? '')?.[1]);
    expect(hiddenCount).toBeGreaterThan(0);
    await expect(cards.filter({ hasText: 'Draft' })).toHaveCount(0);
    const before = await cards.count();
    await shot(page, testInfo, 'AC-F02-1.5', 'drafts-hidden', { fullPage: true });

    // Settings -> Queue: the one switch, off by default.
    await page.goto(`${url}#tab=settings`);
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    const toggle = page.getByRole('switch', { name: 'Show draft PRs' });
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    const box = await toggle.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    await toggle.click();
    await expect(page.getByText('Draft PRs are now listed in the queue.')).toBeAttached();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await shot(page, testInfo, 'AC-F02-1.5', 'drafts-switch-on', { fullPage: true });

    // The queue now lists them, each with its label, and says nothing is hidden.
    await page.goto(`${url}#tab=queue&view=all`);
    await expect(cards.first()).toBeVisible();
    await expect(page.getByTestId('queue-hidden-drafts')).toHaveCount(0);
    await expect(cards).toHaveCount(before + hiddenCount);
    const drafts = cards.filter({ has: page.locator('.ui-tag', { hasText: /^Draft$/ }) });
    await expect(drafts).toHaveCount(hiddenCount);
    await shot(page, testInfo, 'AC-F02-1.5', 'drafts-shown', { fullPage: true });
    // A draft is never in Ready to merge or the low-risk fast path.
    for (const view of ['ready', 'fast']) {
      const answer = await page.evaluate(async (v) => ((await (await fetch(`/api/v1/queue?view=${v}&limit=500`)).json()) as { items: { draft?: boolean }[] }).items.some((i) => i.draft === true), view);
      expect(answer, view).toBe(false);
    }

    // Off again: they are gone and the line is back.
    await page.goto(`${url}#tab=settings`);
    await page.getByRole('switch', { name: 'Show draft PRs' }).click();
    await expect(page.getByRole('switch', { name: 'Show draft PRs' })).toHaveAttribute('aria-checked', 'false');
    await page.goto(`${url}#tab=queue&view=all`);
    await expect(cards).toHaveCount(before);
    await expect(page.getByTestId('queue-hidden-drafts')).toBeVisible();
  });
});
