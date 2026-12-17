import { type ChildProcess, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { AXE_TAGS, noSidewaysScroll, shot } from './helpers.js';

// @AC-F01-3.1 in a browser, from a real limit (F01 T059): the real service and the real worker on one data folder with two sources, each on
// its own mock GitHub. Both sync; then one platform starts answering a rate limit, Sync now is clicked, and the chip says that source is
// partial with the time it will try again, while the other stays synced and the PRs both brought stay listed. Everything is fictional and
// the token is the mock's own, read from a file. Run at 390, 768 and 1440 by the projects.
test.use({ reducedMotion: 'reduce' });

const repo = fileURLToPath(new URL('../../', import.meta.url));
const LAUNCH = 'e2e-partial-sync-launch-token';

let stack: ChildProcess;
let url: string;

test.beforeEach(async () => {
  stack = spawn(process.execPath, ['--import', 'tsx', 'server/test/support/real-stack.ts'], {
    cwd: repo,
    env: { ...process.env, PRDASH_TOKEN: LAUNCH, PRDASH_REAL_STACK_LIMITED: '1', FORCE_COLOR: '0' },
    stdio: ['pipe', 'pipe', 'inherit'],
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

test.afterEach(async () => {
  if (stack.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    stack.once('exit', () => resolve());
    stack.kill('SIGTERM');
    setTimeout(() => stack.kill('SIGKILL'), 10_000).unref();
  });
});

test('@AC-F01-3.1 a source that hits its rate limit says partial with when it retries, the other stays synced, and their PRs stay listed', async ({ page }, testInfo) => {
  const chip = page.locator('.sync-chip');
  const detail = page.locator('#sync-chip-detail');
  await page.goto(`${url}#tab=queue`);
  await expect(chip).toHaveAttribute('data-state', 'synced', { timeout: 30_000 });
  const cards = page.getByRole('listbox', { name: 'Pull requests' }).getByRole('option');
  await expect(cards.first()).toBeVisible();
  const listed = await cards.count();
  expect(listed).toBeGreaterThan(0);

  // One platform now answers a rate limit; the click asks every source to sync.
  stack.stdin?.write('limit\n');
  await new Promise((resolve) => setTimeout(resolve, 200));
  await chip.click();
  await expect(chip).toHaveAttribute('data-state', 'partial', { timeout: 30_000 });
  await expect(chip).toContainText(/Partial sync, retrying at \d{1,2}:\d{2}/);

  // One line is the limited source, partial with its reason and its retry time; the other line says synced.
  const lines = (await detail.textContent())?.split(/(?=\S+: (?:synced|partial sync))/).map((l) => l.trim()) ?? [];
  expect(lines.filter((l) => /: partial sync \(rate-limited\), retrying at \d{1,2}:\d{2}/.test(l))).toHaveLength(1);
  expect(lines.filter((l) => /: synced /.test(l))).toHaveLength(1);

  // The PRs both sources brought are still there: a limit holds the next read, it does not clear the cache.
  await expect(cards).toHaveCount(listed);
  await noSidewaysScroll(page);
  await shot(page, testInfo, 'chip-partial-real-limit');
  expect((await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations).toEqual([]);
});
