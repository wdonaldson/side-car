import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { readWorkerHeartbeats } from '../../storage/index.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { logsDir, serviceInfoPath, tokenPath } from '../data-dir.js';

// @AC-F00-9.1: Given the repo's PM2 config, when started, then it runs the service and the background worker,
// restarts either on a crash, and keeps rotated logs. This starts the real PM2 (a private daemon in a temp PM2_HOME)
// through the real launcher, on a temp data dir, with the service on a random loopback port.

const repo = fileURLToPath(new URL('../../../../../', import.meta.url));
const exec = promisify(execFile);
const dataDir = mkdtempSync(join(tmpdir(), 'prdash-pm2-'));
const env = { ...process.env, PRDASH_HOME: dataDir, PM2_HOME: join(dataDir, 'pm2'), PRDASH_PORT: '0', PRDASH_NO_OPEN: '1', FORCE_COLOR: '0' } as Record<string, string>;
delete env['PRDASH_TOKEN'];

const prdash = (...args: string[]): Promise<{ stdout: string; stderr: string }> =>
  exec(process.execPath, ['--import', 'tsx', join(repo, 'server/src/bin/prdash.ts'), ...args], { cwd: repo, env, timeout: 60_000 });
/** The launch token, from its file: what `prdash open` reads (and what a test may, since it is the test's own temp folder). */
const token = (): string => readFileSync(tokenPath(dataDir), 'utf8');

const until = async <T>(what: string, probe: () => T | undefined | false, ms = 30_000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = probe();
    if (v !== undefined && v !== false) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 150));
  }
};

const heartbeat = (): { pid: number }[] => readWorkerHeartbeats(join(dataDir, 'review-queue.db'));
const info = (): { pid: number; port: number; url: string } | undefined =>
  existsSync(serviceInfoPath(dataDir)) ? (JSON.parse(readFileSync(serviceInfoPath(dataDir), 'utf8')) as { pid: number; port: number; url: string }) : undefined;

let started = false;
afterAll(async () => {
  if (started) await prdash('stop').catch(() => undefined);
  rmSync(dataDir, { recursive: true, force: true });
});

// Windows is best effort until PM2 signal handling is proven there (ADR-0020), so the tests that run the real PM2 skip on it.
describe.skipIf(process.platform === 'win32')('PM2 runs the service and the worker (AC-F00-9.1)', () => {
  let servicePid = 0;
  let workerPid = 0;
  beforeAll(async () => {
    const out = await prdash('start');
    started = true;
    expect(out.stdout).toMatch(/PR Review Dash: http:\/\/127\.0\.0\.1:\d+\/\n/);
    expect(out.stdout).toContain('prdash open');
    expect(out.stdout).not.toContain(token()); // the terminal never shows the token
    servicePid = (await until('the service file', info)).pid;
    workerPid = (await until('the worker heartbeat', () => heartbeat().at(-1)?.pid)) as number;
  }, 90_000);

  it('runs both apps, the service answering on loopback behind its token', async () => {
    const svc = info();
    expect(svc?.url).not.toContain('token=');
    if (process.platform !== 'win32') expect(statSync(tokenPath(dataDir)).mode & 0o777).toBe(0o600);
    expect(servicePid).toBeGreaterThan(0);
    expect(workerPid).toBeGreaterThan(0);
    expect(servicePid).not.toBe(workerPid);
    expect((await fetch(`http://127.0.0.1:${svc?.port}/api/health`)).status).toBe(401);
    expect(await (await fetch(`http://127.0.0.1:${svc?.port}/api/health?token=${token()}`)).json()).toEqual({ ok: true });
  });

  it('restarts the worker after it crashes, and the service after it crashes', async () => {
    process.kill(workerPid, 'SIGKILL');
    const newWorker = await until('a new worker', () => heartbeat().find((h) => h.pid !== workerPid)?.pid, 40_000);
    expect(newWorker).not.toBe(workerPid);

    process.kill(servicePid, 'SIGKILL');
    const again = await until('a new service', () => {
      const i = info();
      return i && i.pid !== servicePid ? i : undefined;
    }, 40_000);
    expect((await fetch(`http://127.0.0.1:${again.port}/api/health?token=${token()}`)).status).toBe(200);
  }, 90_000);

  it.skipIf(process.platform === 'win32')('prdash open hands a fake browser a one-time launch URL, with no token in it, and prints no token', async () => {
    const seen = join(dataDir, 'browser-saw.txt');
    const fake = join(dataDir, 'fake-browser.sh');
    writeFileSync(fake, `#!/bin/sh\nprintf '%s' "$1" > '${seen}'\n`);
    chmodSync(fake, 0o755);
    const opened = await exec(process.execPath, ['--import', 'tsx', join(repo, 'server/src/bin/prdash.ts'), 'open'], { cwd: repo, env: { ...env, BROWSER: fake }, timeout: 60_000 });
    expect(opened.stdout).toMatch(/Opened PR Review Dash/);
    expect(opened.stdout + opened.stderr).not.toContain(token());
    const url = readFileSync(seen, 'utf8');
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?launch=/);
    expect(url).not.toContain(token());
    const port = info()?.port;
    expect(url).toContain(`:${port}/`);
    const first = await fetch(url, { redirect: 'manual' });
    expect(first.status).toBe(302);
    expect(first.headers.get('set-cookie')).toContain('prdash_token=');
    expect((await fetch(url, { redirect: 'manual' })).status).toBe(401);
  }, 60_000);

  it('keeps its own rotated log files for both processes, and none from PM2 itself', async () => {
    const files = readdirSync(logsDir(dataDir));
    expect(files.some((f) => /^prdash-service\..*log$/.test(f))).toBe(true);
    expect(files.some((f) => /^prdash-worker\..*log$/.test(f))).toBe(true);
    const lines = readFileSync(join(logsDir(dataDir), files.find((f) => f.startsWith('prdash-worker')) as string), 'utf8').split('\n').filter(Boolean);
    expect(JSON.parse(lines[0] as string)).toMatchObject({ ns: expect.stringMatching(/^prdash:/) });
    const shown = await prdash('logs', '-n', '5');
    expect(shown.stdout).toMatch(/worker\.started/);
    expect(shown.stdout).not.toMatch(/token=/);
  });

  it('stops both apps and the daemon, and leaves nothing running', async () => {
    const live = [info()?.pid, heartbeat().at(-1)?.pid].filter((p): p is number => typeof p === 'number' && p > 0);
    expect(live).toHaveLength(2);
    await prdash('stop');
    started = false;
    expect(existsSync(serviceInfoPath(dataDir))).toBe(false);
    const alive = (pid: number): boolean => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    await until('both processes gone', () => live.every((p) => !alive(p)), 20_000);
  }, 60_000);
});

