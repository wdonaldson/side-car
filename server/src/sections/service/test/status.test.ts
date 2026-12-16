import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { setPaused } from '../pause.js';
import type { ProcessOps } from '../processes.js';
import { formatStatus, readStatus, WORKER_STALE_MS } from '../status.js';
import { MIGRATIONS, createHeartbeatWriter, createJobQueue, createSqliteJobStore, createUlids, openStorage } from '../../storage/index.js';
import type { Principal, Ulid } from '@prdash/contracts';

// `prdash status` (ADR-0009 Health): the service, the worker, the pause state and the queue depth, read from files and
// SQLite, so it works with everything down.

const T0 = Date.parse('2026-03-02T10:00:00Z');
const who: Principal = { id: '01HZZZZZZZZZZZZZZZZZZZZZZZ' as Ulid, kind: 'local' };
const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'prdash-status-'));
  dirs.push(d);
  return d;
};
const aliveOps = (...pids: number[]): ProcessOps => ({ alive: (p) => pids.includes(p), startedAt: () => undefined, killGroup: () => undefined });

async function withDb(dir: string) {
  const { db } = await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '1.2.3', now: () => T0 });
  const queue = createJobQueue({ store: createSqliteJobStore(db), now: () => T0, ulid: createUlids({ now: () => T0 }) });
  return { db, queue };
}

describe('prdash status', () => {
  it('says everything is stopped on a fresh data dir, without creating anything', () => {
    const dir = tmp();
    const s = readStatus({ dataDir: dir, now: () => T0, processes: aliveOps() });
    expect(s).toMatchObject({ service: { running: false }, worker: { running: false }, paused: false, queue: {} });
    expect(formatStatus(s)).toMatch(/service\s+stopped/i);
    expect(formatStatus(s)).toMatch(/worker\s+stopped/i);
  });

  it('reports a running service (pid, port, no token) and a worker with a fresh heartbeat (pid, version, age)', async () => {
    const dir = tmp();
    const { db, queue } = await withDb(dir);
    createHeartbeatWriter(db, () => T0 - 10_000).register('01HAAAAAAAAAAAAAAAAAAAAAAA' as Ulid, 4001, '1.2.3');
    await queue.enqueue('k', 1, {}, who);
    await queue.enqueue('k', 1, {}, who);
    db.close();
    mkdirSync(join(dir, 'run'), { recursive: true });
    writeFileSync(join(dir, 'run', 'service.json'), JSON.stringify({ pid: 4000, port: 4317, token: 'mock-secret-token', url: 'http://127.0.0.1:4317/?token=mock-secret-token', startedAt: T0 - 5000 }));
    const s = readStatus({ dataDir: dir, now: () => T0, processes: aliveOps(4000, 4001) });
    expect(s.service).toMatchObject({ running: true, pid: 4000, port: 4317 });
    expect(s.worker).toMatchObject({ running: true, pid: 4001, version: '1.2.3', beatAgeMs: 10_000 });
    expect(s.queue).toEqual({ queued: 2 });
    const text = formatStatus(s);
    expect(text).toMatch(/service\s+running.*4000.*4317/);
    expect(text).toMatch(/worker\s+running.*4001.*1\.2\.3/);
    expect(text).toMatch(/queued 2/);
    expect(text).not.toContain('mock-secret-token');
  });

  it('calls a worker stale when its heartbeat is older than 45 s, or its process is gone, and says how to start it', async () => {
    const dir = tmp();
    const { db } = await withDb(dir);
    createHeartbeatWriter(db, () => T0 - WORKER_STALE_MS - 1).register('01HAAAAAAAAAAAAAAAAAAAAAAA' as Ulid, 4001, '1.2.3');
    db.close();
    const old = readStatus({ dataDir: dir, now: () => T0, processes: aliveOps(4001) });
    expect(old.worker.running).toBe(false);
    expect(formatStatus(old)).toMatch(/not running|stale/i);
    expect(formatStatus(old)).toMatch(/prdash start/);
    const dead = readStatus({ dataDir: dir, now: () => T0 - WORKER_STALE_MS, processes: aliveOps() });
    expect(dead.worker.running).toBe(false);
  });

  it('shows the pause state and the queue depth by state, and a draining worker', async () => {
    const dir = tmp();
    const { db, queue } = await withDb(dir);
    createHeartbeatWriter(db, () => T0).register('01HAAAAAAAAAAAAAAAAAAAAAAA' as Ulid, 4001, '1.2.3');
    db.prepare('UPDATE worker_heartbeat SET draining = 1').run();
    await queue.enqueue('k', 1, {}, who);
    const l = await queue.lease(['k'], 'w', 60_000);
    await queue.enqueue('k', 1, {}, who);
    await l?.complete();
    db.close();
    setPaused(dir, true, T0 - 60_000);
    const s = readStatus({ dataDir: dir, now: () => T0, processes: aliveOps(4001) });
    expect(s.paused).toBe(true);
    expect(s.worker).toMatchObject({ running: true, draining: true });
    expect(s.queue).toEqual({ queued: 1, succeeded: 1 });
    const text = formatStatus(s);
    expect(text).toMatch(/paused/i);
    expect(text).toMatch(/prdash resume/);
    expect(text).toMatch(/draining/i);
  });
});

describe('the version a running service reports (ADR-0020)', () => {
  it('shows it when service.json carries one, and not when it does not (an older service)', () => {
    const dir = tmp();
    mkdirSync(join(dir, 'run'), { recursive: true });
    const write = (extra: object): void => writeFileSync(join(dir, 'run', 'service.json'), JSON.stringify({ pid: 4242, port: 5173, startedAt: T0, ...extra }));
    write({ version: '0.2.0' });
    expect(formatStatus(readStatus({ dataDir: dir, now: () => T0, processes: aliveOps(4242) }))).toContain('service  running (pid 4242, port 5173, version 0.2.0)');
    write({});
    expect(formatStatus(readStatus({ dataDir: dir, now: () => T0, processes: aliveOps(4242) }))).toContain('service  running (pid 4242, port 5173)');
  });
});
