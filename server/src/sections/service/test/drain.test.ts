import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Principal, Ulid } from '@prdash/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { drainBeforeMigrate } from '../drain.js';
import type { ProcessOps } from '../processes.js';
import { WORKER_STALE_MS } from '../status.js';
import { MIGRATIONS, createHeartbeatWriter, createJobQueue, createSqliteJobStore, createUlids, openStorage, pendingMigrations, readWorkerHeartbeats } from '../../storage/index.js';

// ADR-0009: an upgrade drains the worker first (it stops leasing and lets running jobs finish), then backs up, migrates and
// resumes. `prdash start` asks a running worker to drain and waits, with a limit and a plain message, before it migrates.

const T0 = Date.parse('2026-03-02T10:00:00Z');
const who: Principal = { id: '01HZZZZZZZZZZZZZZZZZZZZZZZ' as Ulid, kind: 'local' };
const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

const aliveOps = (...pids: number[]): ProcessOps => ({ alive: (pid) => pids.includes(pid), startedAt: () => undefined, killGroup: () => undefined });

async function rig(opts: { worker?: 'fresh' | 'stale' | 'none'; runningJobs?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'prdash-drain-'));
  dirs.push(dir);
  const clock = { now: T0 };
  const { db } = await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => clock.now });
  const queue = createJobQueue({ store: createSqliteJobStore(db), now: () => clock.now, ulid: createUlids({ now: () => clock.now }) });
  if (opts.worker !== 'none') createHeartbeatWriter(db, () => (opts.worker === 'stale' ? T0 - WORKER_STALE_MS - 1 : T0)).register('01HAAAAAAAAAAAAAAAAAAAAAAA' as Ulid, 4001, '0.0.1');
  const leases = [];
  for (let i = 0; i < (opts.runningJobs ?? 0); i++) {
    await queue.enqueue('review.run', 1, {}, who);
    leases.push(await queue.lease(['review.run'], 'w', 600_000));
  }
  const dbPath = join(dir, 'review-queue.db');
  const said: string[] = [];
  const sleeps: number[] = [];
  const deps = (over: Partial<Parameters<typeof drainBeforeMigrate>[0]> = {}): Parameters<typeof drainBeforeMigrate>[0] => ({
    dataDir: dir, now: () => clock.now, timeoutMs: 10_000, pollMs: 1_000, processes: aliveOps(4001), say: (m) => void said.push(m),
    sleep: (ms) => { sleeps.push(ms); clock.now += ms; return Promise.resolve(); }, ...over,
  });
  return { dir, db, dbPath, queue, leases, said, sleeps, deps, clock };
}

describe('drain before migrate', () => {
  it('does nothing when there is no database, no worker row, or a worker that is not running', async () => {
    const none = await rig({ worker: 'none' });
    expect(await drainBeforeMigrate(none.deps())).toEqual({ kind: 'none' });
    const stale = await rig({ worker: 'stale' });
    expect(await drainBeforeMigrate(stale.deps())).toEqual({ kind: 'none' });
    expect(readWorkerHeartbeats(stale.dbPath)[0]?.draining).toBe(false); // a dead worker's row is not asked anything
    const gone = await rig();
    expect(await drainBeforeMigrate(gone.deps({ processes: aliveOps() }))).toEqual({ kind: 'none' });
    const missing = join(tmpdir(), 'prdash-drain-nothing-here');
    expect(await drainBeforeMigrate({ ...gone.deps(), dataDir: missing })).toEqual({ kind: 'none' });
  });

  it('asks a running worker to drain, and goes ahead at once when it has nothing running', async () => {
    const r = await rig();
    const result = await drainBeforeMigrate(r.deps());
    expect(result).toMatchObject({ kind: 'drained', waitedMs: 0 });
    expect(readWorkerHeartbeats(r.dbPath)[0]?.draining).toBe(true);
    expect(r.said.join('\n')).toMatch(/asking the background worker to finish/i);
    expect(r.sleeps).toEqual([]);
  });

  it('waits for a running review, saying how many are left, and goes ahead when they finish', async () => {
    const r = await rig({ runningJobs: 2 });
    let polls = 0;
    const result = await drainBeforeMigrate(r.deps({
      sleep: async (ms) => {
        r.clock.now += ms;
        polls++;
        if (polls === 2) await r.leases[0]?.complete();
        if (polls === 4) await r.leases[1]?.complete();
      },
    }));
    expect(result).toMatchObject({ kind: 'drained', waitedMs: 4_000 });
    expect(r.said.join('\n')).toMatch(/2 reviews are still running/);
    expect(r.said.join('\n')).toMatch(/1 review is still running/);
  });

  it('gives up at the limit with a message that says what is running and how to proceed, and lets the worker carry on', async () => {
    const r = await rig({ runningJobs: 1 });
    const result = await drainBeforeMigrate(r.deps({ timeoutMs: 5_000 }));
    expect(result).toMatchObject({ kind: 'timeout', running: 1, waitedMs: 5_000 });
    expect(readWorkerHeartbeats(r.dbPath)[0]?.draining).toBe(false);
    expect(r.said.join('\n')).not.toMatch(/token/i);
  });

  it('goes ahead if the worker dies while it waits: nothing is left to finish', async () => {
    const r = await rig({ runningJobs: 1 });
    let alive = true;
    const result = await drainBeforeMigrate(r.deps({ processes: { alive: () => alive, startedAt: () => undefined, killGroup: () => undefined }, sleep: (ms) => { r.clock.now += ms; alive = false; return Promise.resolve(); } }));
    expect(result).toMatchObject({ kind: 'drained' });
  });
});

describe('pending migrations', () => {
  it('counts the migrations a database has not had, read-only, and none for a database that is current or absent', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'prdash-pending-'));
    dirs.push(dir);
    const dbPath = join(dir, 'review-queue.db');
    expect(pendingMigrations(dbPath, MIGRATIONS)).toBe(MIGRATIONS.length); // no file: a fresh install needs them all
    const old = await openStorage({ dataDir: dir, migrations: MIGRATIONS.slice(0, 2), appVersion: '0.0.1', now: () => T0 });
    old.db.close();
    expect(pendingMigrations(dbPath, MIGRATIONS)).toBe(MIGRATIONS.length - 2);
    const now = await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.2', now: () => T0 });
    now.db.close();
    expect(pendingMigrations(dbPath, MIGRATIONS)).toBe(0);
  });
});
