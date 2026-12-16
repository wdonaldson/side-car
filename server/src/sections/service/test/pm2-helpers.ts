import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cpus, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll } from 'vitest';
import type { Principal } from '@prdash/contracts';
import {
  MIGRATIONS, createJobQueue, createSqliteJobStore, createSqliteLedgerStore, createSqliteSettingsStore, createUlids, openStorage, readPrincipalId, readWorkerHeartbeats,
  type Db, type JobQueueAdmin,
} from '../../storage/index.js';
import { logsDir, serviceInfoPath } from '../data-dir.js';

/** Shared by the tests that run the real PM2 through the real launcher on a temp data dir. */
export const repo = fileURLToPath(new URL('../../../../../', import.meta.url));
const exec = promisify(execFile);

/**
 * How much longer than usual a wait may take: the one-minute load average per core (at least 1, at most 4), times
 * `PRDASH_TEST_TIME_SCALE` for a slow runner. A full CI run on a busy laptop or a shared runner starts PM2 several times
 * slower than a quiet machine does; a fixed ceiling then fails a healthy test (#212).
 */
export const loadFactor = (): number => Math.min(4, Math.max(1, (loadavg()[0] ?? 0) / Math.max(1, cpus().length))) * (Number(process.env['PRDASH_TEST_TIME_SCALE']) || 1);
/** A wait or a test timeout, in ms, stretched by `loadFactor`. */
export const scaled = (ms: number): number => Math.round(ms * loadFactor());

/** The data dirs of this file's PM2 runs, so a timeout can say what the worker was doing. */
const watched = new Set<string>();

export const launcherEnv = (dataDir: string, extra: Record<string, string> = {}): Record<string, string> => {
  watched.add(dataDir);
  const env = { ...process.env, PRDASH_HOME: dataDir, PM2_HOME: join(dataDir, 'pm2'), PRDASH_PORT: '0', PRDASH_NO_OPEN: '1', FORCE_COLOR: '0', ...extra } as Record<string, string>;
  delete env['PRDASH_TOKEN'];
  return env;
};

export const prdashCli = (env: Record<string, string>, ...args: string[]): Promise<{ stdout: string; stderr: string }> =>
  exec(process.execPath, ['--import', 'tsx', join(repo, 'server/src/bin/prdash.ts'), ...args], { cwd: repo, env, timeout: scaled(90_000) });

const tail = (path: string, lines: number): string => {
  try {
    return readFileSync(path, 'utf8').trimEnd().split('\n').slice(-lines).join('\n');
  } catch {
    return '(unreadable)';
  }
};

/** What the worker and the service were doing: their heartbeats, the service file, and the last log lines of each log. */
export function describeRun(dataDir: string): string {
  const out: string[] = [`data dir ${dataDir}`];
  const dbPath = join(dataDir, 'review-queue.db');
  try {
    const beats = existsSync(dbPath) ? readWorkerHeartbeats(dbPath) : [];
    out.push(beats.length === 0 ? 'worker heartbeats: none' : `worker heartbeats: ${beats.map((b) => `pid ${b.pid} ${b.appVersion}${b.draining ? ' draining' : ''}, last beat ${Math.round((Date.now() - b.beatAt) / 1000)} s ago, ${alive(b.pid) ? 'alive' : 'not running'}`).join('; ')}`);
  } catch (e) {
    out.push(`worker heartbeats: could not be read (${(e as Error).message})`);
  }
  const info = serviceInfoPath(dataDir);
  out.push(existsSync(info) ? `service file: ${tail(info, 5)}` : 'service file: absent');
  const logs = logsDir(dataDir);
  for (const name of existsSync(logs) ? readdirSync(logs).sort() : []) out.push(`--- ${name} (last 15 lines)\n${tail(join(logs, name), 15)}`);
  return out.join('\n');
}

/** Poll until the probe returns a value. The ceiling is scaled by the machine's load; a timeout says what the run was doing. */
export const until = async <T>(what: string, probe: () => T | undefined | false | Promise<T | undefined | false>, ms = 60_000): Promise<T> => {
  const limit = scaled(ms);
  const end = Date.now() + limit;
  for (;;) {
    const v = await probe();
    if (v !== undefined && v !== false) return v;
    if (Date.now() > end) throw new Error(`Timed out after ${Math.round(limit / 1000)} s waiting for ${what}\n${[...watched].map(describeRun).join('\n')}`);
    await new Promise((r) => setTimeout(r, 150));
  }
};

/**
 * One PM2 test file at a time, across every Vitest worker and every run on this machine: each starts a daemon, a service
 * and a worker, and three of those starting together is what made the waits time out under load (#212). A mkdir is the
 * lock (atomic); it holds the owner's pid, and a lock whose owner is gone or that is over 20 minutes old is taken over.
 * Call it at the top of a test file, before its own `beforeAll`.
 */
export function serialPm2(): void {
  const lock = join(tmpdir(), 'prdash-pm2-tests.lock');
  const owner = join(lock, 'owner');
  const stale = (): boolean => {
    try {
      const { pid, at } = JSON.parse(readFileSync(owner, 'utf8')) as { pid: number; at: number };
      return !alive(pid) || Date.now() - at > 20 * 60_000;
    } catch {
      return !existsSync(lock) ? false : Date.now() - statSync(lock).mtimeMs > 10_000; // a lock with no owner file yet is being made
    }
  };
  beforeAll(async () => {
    for (;;) {
      try {
        mkdirSync(lock);
        writeFileSync(owner, JSON.stringify({ pid: process.pid, at: Date.now() }));
        return;
      } catch {
        if (stale()) rmSync(lock, { recursive: true, force: true });
        else await new Promise((r) => setTimeout(r, 500));
      }
    }
  }, 30 * 60_000);
  afterAll(() => {
    rmSync(lock, { recursive: true, force: true });
  });
}

export const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * A second connection to the running app's database, for enqueueing a job and reading the ledger from the test. The
 * worker honours the active-hours setting (US Eastern, weekdays, by default), so a test of the worker's behaviour that
 * must not depend on the day it runs on first sets Global active hours to every hour of every day, the way a user would.
 */
export async function openTestDb(dataDir: string): Promise<{ db: Db; queue: JobQueueAdmin; principal: Principal; ledger: ReturnType<typeof createSqliteLedgerStore> }> {
  const { db } = await openStorage({ dataDir, migrations: MIGRATIONS, appVersion: 'test', now: Date.now, migrate: false });
  const ulid = createUlids({ now: Date.now });
  const principalId = readPrincipalId(db);
  void createSqliteSettingsStore(db).put({
    id: ulid(), ownerId: principalId, scopeKey: 'global', layer: 'global', key: 'time.activeHours', itemId: '',
    value: { timeZone: 'UTC', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], start: '00:00', end: '24:00' }, updatedAt: Date.now(), updatedBy: principalId,
  });
  return {
    db,
    queue: createJobQueue({ store: createSqliteJobStore(db), now: Date.now, ulid }),
    principal: { id: readPrincipalId(db), kind: 'local' },
    ledger: createSqliteLedgerStore({ db, ulid, localDay: (at) => new Date(at).toISOString().slice(0, 10) }),
  };
}
