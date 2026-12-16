import { mkdtempSync, readFileSync, rmSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Principal, Ulid } from '@prdash/contracts';
import { createLoggerFactory, memoryDestination } from '@prdash/core';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { NeedsMigrationError, createJobQueue, createSqliteJobStore, createUlids, openStorage, MIGRATIONS } from '../../storage/index.js';
import { serviceInfoPath } from '../data-dir.js';
import { startService, startWorker } from '../process.js';

// The two processes PM2 runs (ADR-0008): the service and the worker. Their bins are thin; these are the bodies.

const dirs: string[] = [];
const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (stops.length > 0) await (stops.pop() as () => Promise<void>)();
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'prdash-proc-'));
  dirs.push(d);
  return d;
};
const T0 = Date.parse('2026-03-02T10:00:00Z');
const who: Principal = { id: '01HZZZZZZZZZZZZZZZZZZZZZZZ' as Ulid, kind: 'local' };

async function migrated(dir: string): Promise<void> {
  const { db } = await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => T0 });
  db.close();
}

describe('the worker', () => {
  function manualSchedule() {
    const tasks: { fn: () => void; ms: number; live: boolean }[] = [];
    return {
      schedule: (fn: () => void, ms: number) => {
        const t = { fn, ms, live: true };
        tasks.push(t);
        return () => { t.live = false; };
      },
      tick: () => tasks.filter((t) => t.live).forEach((t) => t.fn()),
      live: () => tasks.filter((t) => t.live).length,
    };
  }

  it('opens a current database, writes its heartbeat, beats on a timer, and stops cleanly', async () => {
    const dir = tmp();
    await migrated(dir);
    const clock = { now: T0 };
    const sched = manualSchedule();
    const worker = await startWorker({ dataDir: dir, appVersion: '0.0.1', now: () => clock.now, schedule: sched.schedule, heartbeatMs: 15_000, logs: createLoggerFactory({ destination: memoryDestination() }) });
    const read = (): { pid: number; beat_at: number; app_version: string; draining: number; started_at: number }[] => {
      const db = new Database(join(dir, 'review-queue.db'), { readonly: true });
      try {
        return db.prepare('SELECT pid, beat_at, started_at, app_version, draining FROM worker_heartbeat').all() as never;
      } finally {
        db.close();
      }
    };
    expect(read()).toEqual([{ pid: process.pid, beat_at: T0, started_at: T0, app_version: '0.0.1', draining: 0 }]);
    clock.now = T0 + 15_000;
    sched.tick();
    expect(read()[0]?.beat_at).toBe(T0 + 15_000);
    await worker.stop();
    expect(sched.live()).toBe(0);
    clock.now = T0 + 30_000;
    sched.tick();
    expect(read()[0]?.beat_at).toBe(T0 + 15_000); // no beat after stop
  });

  it('recovers jobs whose lease expired while no worker was running, before it does anything else', async () => {
    const dir = tmp();
    await migrated(dir);
    const clock = { now: T0 };
    const db = new Database(join(dir, 'review-queue.db'));
    const queue = createJobQueue({ store: createSqliteJobStore(db), now: () => clock.now, ulid: createUlids({ now: () => clock.now }) });
    const job = await queue.enqueue('review.run', 1, {}, who);
    await queue.lease(['review.run'], 'old-worker', 60_000);
    db.close();

    clock.now = T0 + 120_000;
    const dest = memoryDestination();
    const worker = await startWorker({ dataDir: dir, appVersion: '0.0.1', now: () => clock.now, schedule: manualSchedule().schedule, logs: createLoggerFactory({ destination: dest }) });
    stops.push(() => worker.stop());
    expect(worker.recovered.map((j) => [j.id, j.state, j.attempt])).toEqual([[job.id, 'queued', 1]]);
    expect(dest.entries().find((e) => e['evt'] === 'worker.recovered')).toMatchObject({ ns: 'prdash:service:worker', data: { count: 1 } });
  });

  it('refuses to start on a database that needs migrating: only the launcher migrates', async () => {
    await expect(startWorker({ dataDir: tmp(), appVersion: '0.0.1', now: () => T0, schedule: manualSchedule().schedule, logs: createLoggerFactory({ destination: memoryDestination() }) })).rejects.toBeInstanceOf(NeedsMigrationError);
  });
});

describe('the service', () => {
  it('serves on loopback behind the launch token, publishes where it is, and stops cleanly', async () => {
    const dir = tmp();
    const service = await startService({ dataDir: dir, token: 'test-token-0123456789', port: 0, webRoot: join(dir, 'no-web'), now: () => T0, logs: createLoggerFactory({ destination: memoryDestination() }) });
    stops.push(() => service.stop());
    expect(service.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?token=test-token-0123456789$/);

    const info = JSON.parse(readFileSync(serviceInfoPath(dir), 'utf8')) as { pid: number; port: number; token: string; startedAt: number; url: string };
    expect(info).toMatchObject({ pid: process.pid, startedAt: T0, token: 'test-token-0123456789', url: service.url });
    if (process.platform !== 'win32') expect(statSync(serviceInfoPath(dir)).mode & 0o777).toBe(0o600);

    const base = `http://127.0.0.1:${info.port}`;
    expect((await fetch(`${base}/api/health`)).status).toBe(401);
    const ok = await fetch(`${base}/api/health?token=test-token-0123456789`);
    expect(await ok.json()).toEqual({ ok: true });

    await service.stop();
    expect(existsSync(serviceInfoPath(dir))).toBe(false);
    await expect(fetch(`${base}/api/health?token=test-token-0123456789`)).rejects.toThrow();
  });

  it('makes its own token when none is given', async () => {
    const dir = tmp();
    const service = await startService({ dataDir: dir, port: 0, webRoot: join(dir, 'no-web'), now: () => T0, logs: createLoggerFactory({ destination: memoryDestination() }) });
    stops.push(() => service.stop());
    expect(service.url).toMatch(/token=[A-Za-z0-9_-]{20,}$/);
  });
});
