import { existsSync as realExists, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';

// #212: a read of the database must never leave a live database without its -wal and -shm. The launcher, the About screen and
// the tests read the database while the worker and the service start up; when a read found no -wal or -shm and then removed
// "its own" after another process had created them, that process kept writing into files nobody else could see: its heartbeat
// never reached a reader, and the PM2 tests waited for it until they timed out. A reader that still sees no sidecars when it
// starts is simulated here (the flag below), with the real writer holding the database open throughout.

const state = { hideSidecars: false };
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>();
  return { ...real, existsSync: (p: string) => (state.hideSidecars && /-(wal|shm)$/.test(String(p)) ? false : real.existsSync(p)) };
});

const { readDatabaseVersions, readMigrationHistory } = await import('../adapters/migration-runner.js');
const { readWorkerHeartbeats } = await import('../adapters/heartbeat-store.js');

const dirs: string[] = [];
afterEach(() => {
  state.hideSidecars = false;
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

function liveWriter(): { path: string; db: Database.Database } {
  const dir = mkdtempSync(join(tmpdir(), 'prdash-live-'));
  dirs.push(dir);
  const path = join(dir, 'review-queue.db');
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO meta VALUES ('schema_version', '1'), ('app_version', '0.1.0');
    CREATE TABLE migration_history (version INTEGER, section TEXT, applied_at INTEGER, app_version TEXT, backup_path TEXT);
    CREATE TABLE worker_heartbeat (instance_id TEXT PRIMARY KEY, pid INTEGER, started_at INTEGER, beat_at INTEGER, app_version TEXT, draining INTEGER)`);
  return { path, db };
}
const beat = (db: Database.Database, n: number): void => void db.prepare(`INSERT INTO worker_heartbeat VALUES (?, 1, ?, ?, '0.1.0', 0) ON CONFLICT(instance_id) DO UPDATE SET beat_at = excluded.beat_at`).run('w', n, n);

describe.each([
  ['readDatabaseVersions', (p: string) => readDatabaseVersions(p)],
  ['readMigrationHistory', (p: string) => readMigrationHistory(p)],
])('%s, while a worker has the database open', (_name, read) => {
  it('leaves the worker its -wal and -shm, so a later reader still sees what the worker writes', () => {
    const { path, db } = liveWriter();
    beat(db, 1);
    expect(realExists(`${path}-wal`)).toBe(true);

    state.hideSidecars = true; // the reader looked before the worker's files existed
    read(path);
    state.hideSidecars = false;

    expect(realExists(`${path}-wal`), '-wal was removed from under the worker').toBe(true);
    expect(realExists(`${path}-shm`), '-shm was removed from under the worker').toBe(true);
    beat(db, 2);
    expect(readWorkerHeartbeats(path).map((h) => h.beatAt)).toEqual([2]);
    db.close();
  });
});
