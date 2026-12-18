import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

// F18 story 8 (#678): a page whose session is not the service's current one says so once, and two copies on one machine do not sign each other
// out. Both run the real service (`server/src/bin/service.ts`) on ports of their own, so restarting one under an open page is real.
//   @AC-F18-8.14 the service restarts with a new launch token under an open page: the next call answers 401, the app shows one message,
//                no Try again, and the live channel stops asking.
//   @AC-F18-8.15 two copies on two ports in one browser context each keep their own cookie and neither signs the other out.

const repo = fileURLToPath(new URL('../../', import.meta.url));
const MESSAGE = /This page is no longer signed in to PR Review Dash\.\s*Open it again with prdash open\./;

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });

interface Copy { port: number; token: string; stop(): Promise<void> }
const copies: Copy[] = [];
const homes: string[] = [];

async function start(port: number, token: string): Promise<Copy> {
  const home = mkdtempSync(join(tmpdir(), 'prdash-session-'));
  homes.push(home);
  const env = { ...process.env, PRDASH_HOME: home, PRDASH_PORT: String(port), PRDASH_TOKEN: token, FORCE_COLOR: '0' } as Record<string, string>;
  const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', join(repo, 'server/src/bin/service.ts')], { cwd: repo, env, stdio: 'ignore' });
  const end = Date.now() + 40_000;
  for (;;) {
    const up = await fetch(`http://127.0.0.1:${port}/api/health?token=${token}`).then((r) => r.ok, () => false);
    if (up) break;
    if (Date.now() > end) throw new Error(`the service on ${port} did not start`);
    await new Promise((r) => setTimeout(r, 200));
  }
  const copy: Copy = {
    port,
    token,
    stop: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once('exit', () => resolve());
        child.kill('SIGTERM');
        setTimeout(() => child.kill('SIGKILL'), 8_000).unref();
      }),
  };
  copies.push(copy);
  return copy;
}

test.afterEach(async () => {
  while (copies.length > 0) await copies.pop()?.stop();
  while (homes.length > 0) rmSync(homes.pop() as string, { recursive: true, force: true });
});

test.describe('a lost session and two copies on one machine', () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) < 1200, 'a service-level check: one viewport is enough');

  test('@AC-F18-8.14 a restart with a new token under an open page: one message, no Try again, the live channel stops', async ({ page }) => {
    const port = await freePort();
    const first = await start(port, 'first-launch-token-0123456789');
    const sockets: string[] = [];
    page.on('websocket', (ws) => sockets.push(ws.url()));
    await page.goto(`http://127.0.0.1:${port}/?token=${first.token}#tab=queue`);
    await expect(page.getByRole('heading', { level: 1, name: 'Full queue' })).toBeVisible();
    await expect(page.getByText(MESSAGE)).toHaveCount(0);

    // The app is restarted (a new launch token); this page's cookie is now not the service's current one.
    await first.stop();
    await start(port, 'second-launch-token-0123456789');

    // The next thing the page asks, here a screen it has not opened, answers 401.
    await page.getByRole('link', { name: 'History' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'no longer signed in' })).toHaveCount(1);
    await expect(page.getByRole('alert').filter({ hasText: 'no longer signed in' })).toHaveText(MESSAGE);
    await expect(page.getByRole('button', { name: /try again/i })).toHaveCount(0);
    await expect(page.getByText(/reply is not JSON/i)).toHaveCount(0);

    // Nothing is retried after that: no new socket in a stretch longer than the channel's retry.
    const settled = sockets.length;
    await page.waitForTimeout(4_500);
    expect(sockets.length).toBe(settled);
    await expect(page.getByRole('alert').filter({ hasText: 'no longer signed in' })).toHaveCount(1);
  });

  test('@AC-F18-8.15 two copies on two ports in one browser context sign each other in, not out', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const [portA, portB] = [await freePort(), await freePort()];
      const a = await start(portA, 'copy-a-launch-token-0123456789');
      const b = await start(portB, 'copy-b-launch-token-0123456789');
      const pageA = await context.newPage();
      const pageB = await context.newPage();
      await pageA.goto(`http://127.0.0.1:${a.port}/?token=${a.token}#tab=queue`);
      await expect(pageA.getByRole('heading', { level: 1, name: 'Full queue' })).toBeVisible();
      await pageB.goto(`http://127.0.0.1:${b.port}/?token=${b.token}#tab=queue`);
      await expect(pageB.getByRole('heading', { level: 1, name: 'Full queue' })).toBeVisible();

      // The browser holds one cookie for each copy, named for its port.
      const names = (await context.cookies()).map((c) => c.name).filter((n) => n.startsWith('prdash_token'));
      expect(names.sort()).toEqual([`prdash_token_${a.port}`, `prdash_token_${b.port}`].sort());

      // Opening the second did not sign the first out: it still answers, with no message.
      await pageA.getByRole('link', { name: 'History' }).click();
      await expect(pageA.getByRole('heading', { level: 1, name: 'History' })).toBeVisible();
      await expect(pageA.getByText(/no longer signed in/)).toHaveCount(0);
      await pageB.getByRole('link', { name: 'History' }).click();
      await expect(pageB.getByRole('heading', { level: 1, name: 'History' })).toBeVisible();
      await expect(pageB.getByText(/no longer signed in/)).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
});
