import { type ChildProcess, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { shot } from '../support/shots.js';

// @AC-F02-1.1 on real data (F02 T020 to T022): the real service and the real worker on one data folder, the mock GitHub as the
// platform, no fixture adapter. A token file is set up and a source added through the app's own routes, the worker syncs, and the
// Full queue lists the mock's open PRs, with what the app does not know yet said as "unknown". History is its empty state.
// Everything is fictional; the token is the mock's own and is read from a file, never typed.
test.use({ reducedMotion: 'reduce' });

const repo = fileURLToPath(new URL('../../', import.meta.url));
const LAUNCH = 'e2e-real-queue-launch-token';

let stack: ChildProcess;
let url: string;

// The stack runs in its own process (`server/test/support/real-stack.ts`): the real service and worker on a temporary data folder.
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

test.describe('Full queue on real data', () => {
  test('@AC-F02-1.1 shows the PRs a real source synced, best score first, with unknowns said and never guessed', async ({ page }, testInfo) => {
    await page.goto(`${url}#tab=queue`);
    await expect(page.getByRole('heading', { level: 1, name: 'Full queue' })).toBeVisible();
    const cards = page.getByRole('listbox', { name: 'Pull requests' }).getByRole('option');
    await expect(cards.first()).toBeVisible();
    await expect(page.locator('.queue-view-name strong')).toHaveText('Waiting on me');
    const scores = (await cards.locator('.queue-card__score strong').allTextContents()).map(Number);
    expect(scores.length).toBeGreaterThan(0);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    await expect(page.getByTestId('queue-count')).toHaveText(`${scores.length} ${scores.length === 1 ? 'PR' : 'PRs'}`);
    // The risk tier is `facts.risk`'s, with the rule it came from; where no rule gives one it is "unknown", never low. Replies and new commits are unknown until F07.
    const first = await page.evaluate(async () => ((await (await fetch('/api/v1/queue?limit=500')).json()) as { items: { risk: string; riskFrom: string }[] }).items[0]);
    expect(first?.riskFrom.length).toBeGreaterThan(0);
    const riskNames: Record<string, string> = { high: 'High risk', medium: 'Medium risk', low: 'Low risk', unknown: 'Risk unknown' };
    const riskName = riskNames[first?.risk ?? 'unknown'] ?? 'Risk unknown';
    await expect(cards.first().getByText(riskName)).toBeVisible();
    // Beside other panes (a tablet) a card leaves its label row to the details, by design: the replies are checked there.
    const width = page.viewportSize()?.width ?? 0;
    if (width < 768 || width >= 1280) await expect(cards.first().getByText('Replies unknown')).toBeVisible();
    // What the platform requires comes from the rules the connector read for the branch, so the approvals are counted against a number, not "unknown".
    await expect(cards.first().getByText(/unknown approvals/)).toHaveCount(0);
    await shot(page, testInfo, 'AC-F02-1.1', 'real-queue-waiting-on-me', { fullPage: true });
    // The rules for the branch were read, so "Ready to merge" judges every PR; a view still says why when a fact is missing.
    const views = await page.evaluate(async () => ((await (await fetch('/api/v1/queue?view=all')).json()) as { views: { id: string; hint: string }[] }).views);
    expect(views.find((v) => v.id === 'ready')?.hint).not.toContain('not judged');
  });

  test('@AC-F02-1.1 History reads the real stores and shows its empty state, not the fixture', async ({ page }) => {
    await page.goto(`${url}#tab=history`);
    await expect(page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible();
    const history = await page.evaluate(async () => (await (await fetch('/api/v1/history')).json()) as { total: number; all: number });
    expect([history.total, history.all]).toEqual([0, 0]);
  });
});
