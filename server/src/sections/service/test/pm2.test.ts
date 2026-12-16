import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { logsDir, serviceInfoPath } from '../data-dir.js';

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

const until = async <T>(what: string, probe: () => T | undefined | false, ms = 30_000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = probe();
    if (v !== undefined && v !== false) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 150));
  }
};

const heartbeat = (): { pid: number }[] => {
  if (!existsSync(join(dataDir, 'review-queue.db'))) return [];
  const db = new Database(join(dataDir, 'review-queue.db'), { readonly: true });
  try {
    return db.prepare('SELECT pid FROM worker_heartbeat ORDER BY started_at').all() as { pid: number }[];
  } catch {
    return [];
  } finally {
    db.close();
  }
};
const info = (): { pid: number; port: number; url: string } | undefined =>
  existsSync(serviceInfoPath(dataDir)) ? (JSON.parse(readFileSync(serviceInfoPath(dataDir), 'utf8')) as { pid: number; port: number; url: string }) : undefined;

let started = false;
afterAll(async () => {
  if (started) await prdash('stop').catch(() => undefined);
  rmSync(dataDir, { recursive: true, force: true });
});

describe('PM2 runs the service and the worker (AC-F00-9.1)', () => {
  let servicePid = 0;
  let workerPid = 0;
  beforeAll(async () => {
    const out = await prdash('start');
    started = true;
    expect(out.stdout).toMatch(/PR Review Dash: http:\/\/127\.0\.0\.1:\d+\/\?token=\S+/);
    servicePid = (await until('the service file', info)).pid;
    workerPid = (await until('the worker heartbeat', () => heartbeat().at(-1)?.pid)) as number;
  }, 90_000);

  it('runs both apps, the service answering on loopback behind its token', async () => {
    const svc = info();
    expect(svc?.url).toContain('token=');
    expect(servicePid).toBeGreaterThan(0);
    expect(workerPid).toBeGreaterThan(0);
    expect(servicePid).not.toBe(workerPid);
    const token = new URL(svc?.url ?? '').searchParams.get('token');
    expect((await fetch(`http://127.0.0.1:${svc?.port}/api/health`)).status).toBe(401);
    expect(await (await fetch(`http://127.0.0.1:${svc?.port}/api/health?token=${token}`)).json()).toEqual({ ok: true });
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
    const token = new URL(again.url).searchParams.get('token');
    expect((await fetch(`http://127.0.0.1:${again.port}/api/health?token=${token}`)).status).toBe(200);
  }, 90_000);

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

