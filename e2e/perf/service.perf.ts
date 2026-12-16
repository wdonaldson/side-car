import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { limitOf } from './budget.js';

// perf:cold-start and perf:memory (AC-F00-6.2): start the local service from nothing (a fresh process), open the
// shell, and read the time to first paint and the resident memory of the service process. The service is the
// dev entry (`server/src/bin/dev.ts`), the same app the PM2 `prdash-service` runs. "From cache" joins this check
// when the PR cache exists (F01). Run by `npm run perf`, not by ci.

const root = fileURLToPath(new URL('../../', import.meta.url));
const token = 'perf-service-token';
let child: ChildProcess | undefined;

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });

test.afterEach(() => {
  if (child !== undefined && child.exitCode === null) child.kill('SIGKILL');
  child = undefined;
});

async function start(): Promise<{ port: number; t0: number; pid: number }> {
  const port = await freePort();
  const t0 = Date.now();
  child = spawn(process.execPath, ['--import', 'tsx', 'server/src/bin/dev.ts'], {
    cwd: root,
    env: { ...process.env, PRDASH_NO_OPEN: '1', PRDASH_TOKEN: token, PRDASH_PORT: String(port) },
    stdio: 'ignore',
  });
  const pid = child.pid;
  if (pid === undefined) throw new Error('the service did not start');
  const end = t0 + 30_000;
  for (;;) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/?token=${token}`)).ok) return { port, t0, pid };
    } catch {
      // not listening yet
    }
    if (Date.now() > end) throw new Error('the service did not answer within 30 s');
    await new Promise((r) => setTimeout(r, 25));
  }
}

const rssMb = (pid: number): number => Number(execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' }).trim()) / 1024;

test('cold start to first paint', async ({ page }) => {
  const { port, t0 } = await start();
  await page.goto(`http://127.0.0.1:${port}/?token=${token}`);
  const paintedAt = await page.evaluate(async () => {
    const find = (): PerformanceEntry | undefined => performance.getEntriesByName('first-contentful-paint')[0];
    for (let i = 0; i < 200 && find() === undefined; i += 1) await new Promise((r) => setTimeout(r, 25));
    const fcp = find();
    return fcp === undefined ? undefined : performance.timeOrigin + fcp.startTime;
  });
  expect(paintedAt, 'the page never painted').toBeDefined();
  const elapsed = (paintedAt as number) - t0;
  const limit = limitOf('cold-start');
  console.log(`perf:cold-start process start to first paint ${elapsed.toFixed(0)} ms (limit ${limit} ms)`);
  expect(elapsed).toBeLessThan(limit);
});

test('memory of the service process', async ({ page }) => {
  const { port, pid } = await start();
  await page.goto(`http://127.0.0.1:${port}/?token=${token}`);
  await expect(page).toHaveTitle('PR Review Dash');
  await page.waitForTimeout(500);
  const mb = rssMb(pid);
  const limit = limitOf('memory-service');
  console.log(`perf:memory service resident set ${mb.toFixed(0)} MB (limit ${limit} MB)`);
  expect(mb).toBeLessThan(limit);
});
