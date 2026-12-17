import { type ChildProcess, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { shot } from '../support/shots.js';

// @AC-F17-1.1 on real data (F17 T045): the Low-risk fast path of the real service over the mock's `fast-path` scenario (the same
// scenario `PRDASH_MOCK_SCENARIO=fast-path npm run dev:mock` serves). The file kinds and the risk tier come from the changed paths the
// worker synced and cached, so a docs or tests PR with green checks and no conflict is listed, and the others are judged and left off.
// Everything is fictional; the token is the mock's own.
test.use({ reducedMotion: 'reduce' });

const repo = fileURLToPath(new URL('../../', import.meta.url));
const LAUNCH = 'e2e-fast-path-launch-token';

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

test.describe('Low-risk fast path on real data', () => {
  test('@AC-F17-1.1 lists the docs and tests PRs with green checks and no conflict, and no other', async ({ page }, testInfo) => {
    await page.goto(`${url}#tab=queue&view=fast`);
    await expect(page.getByRole('heading', { level: 1, name: 'Full queue' })).toBeVisible();
    await expect(page.locator('.queue-view-name strong')).toHaveText('Low-risk fast path');
    const cards = page.getByRole('listbox', { name: 'Pull requests' }).getByRole('option');
    // 201 and 207. Not 202 (source), 203 (failing checks), 204 (no checks), 205 (a draft), 206 (a conflict).
    await expect(cards).toHaveCount(2);
    await expect(cards.filter({ hasText: 'Document the retry settings' })).toHaveCount(1);
    await expect(cards.filter({ hasText: 'Cover the schedule edge cases' })).toHaveCount(1);
    await expect(page.getByTestId('queue-count')).toHaveText('2 PRs');
    await shot(page, testInfo, 'AC-F17-1.1', 'real-fast-path', { fullPage: true });
    const answer = await page.evaluate(async () => (await (await fetch('/api/v1/queue?view=fast&limit=500')).json()) as { items: { number: number }[]; views: { id: string; count: number; hint: string }[] });
    expect(answer.items.map((i) => i.number).sort()).toEqual([201, 207]);
    expect(answer.views.find((v) => v.id === 'fast')?.hint).not.toContain('not judged');
  });
});
