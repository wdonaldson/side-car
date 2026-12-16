import { existsSync } from 'node:fs';
import type { Ulid } from '@prdash/contracts';
import Database from 'better-sqlite3';

export interface WorkerHeartbeat {
  instanceId: string;
  pid: number;
  startedAt: number;
  beatAt: number;
  appVersion: string;
  draining: boolean;
}

/** The worker's row in `worker_heartbeat` (ADR-0008, ADR-0009): written at start, refreshed on a timer. */
export function createHeartbeatWriter(db: Database.Database, now: () => number) {
  const insert = db.prepare(
    `INSERT INTO worker_heartbeat (instance_id, pid, started_at, beat_at, app_version, draining) VALUES (?, ?, ?, ?, ?, 0)
     ON CONFLICT(instance_id) DO UPDATE SET beat_at = excluded.beat_at`,
  );
  const beat = db.prepare('UPDATE worker_heartbeat SET beat_at = ? WHERE instance_id = ?');
  const isDraining = db.prepare('SELECT draining FROM worker_heartbeat WHERE instance_id = ?');
  const purge = db.prepare('DELETE FROM worker_heartbeat');
  return {
    /** Writes this worker's row. The single-instance lock is held, so any row already there is a dead worker's: it goes. */
    register(instanceId: Ulid, pid: number, appVersion: string): void {
      const t = now();
      db.transaction(() => {
        purge.run();
        insert.run(instanceId, pid, t, t, appVersion);
      }).immediate();
    },
    beat(instanceId: Ulid): void {
      beat.run(now(), instanceId);
    },
    /** True once an upgrade asked this worker to drain: stop leasing, finish what is running (ADR-0009). */
    isDraining(instanceId: Ulid): boolean {
      return (isDraining.get(instanceId) as { draining: number } | undefined)?.draining === 1;
    },
  };
}

/** Reads the heartbeats without writing, for the launcher, `diag` and tests. Empty when there is no database yet. */
export function readWorkerHeartbeats(dbPath: string): WorkerHeartbeat[] {
  if (!existsSync(dbPath)) return [];
  const db = new Database(dbPath, { readonly: true });
  try {
    const rows = db.prepare('SELECT instance_id, pid, started_at, beat_at, app_version, draining FROM worker_heartbeat ORDER BY started_at, instance_id').all() as {
      instance_id: string; pid: number; started_at: number; beat_at: number; app_version: string; draining: number;
    }[];
    return rows.map((r) => ({ instanceId: r.instance_id, pid: r.pid, startedAt: r.started_at, beatAt: r.beat_at, appVersion: r.app_version, draining: r.draining !== 0 }));
  } catch {
    return []; // the table is not there yet
  } finally {
    db.close();
  }
}

/** Asks every running worker to drain (an upgrade is coming). Used by the launcher before it migrates. Returns how many were asked. */
export function requestDrain(dbPath: string): number {
  if (!existsSync(dbPath)) return 0;
  const db = new Database(dbPath);
  try {
    db.pragma('busy_timeout = 5000');
    return db.prepare('UPDATE worker_heartbeat SET draining = 1').run().changes;
  } finally {
    db.close();
  }
}

/** One value of the `meta` table, read-only; undefined when there is no database, no table or no such key. */
export function readMetaValue(dbPath: string, key: string): string | undefined {
  if (!existsSync(dbPath)) return undefined;
  const db = new Database(dbPath, { readonly: true });
  try {
    return (db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined)?.value;
  } catch {
    return undefined;
  } finally {
    db.close();
  }
}

/** Opens an existing, current database for a short command (`prdash resume`): no migration, no backup. Undefined when there is none. */
export function openExistingDatabase(dbPath: string): Database.Database | undefined {
  if (!existsSync(dbPath)) return undefined;
  const db = new Database(dbPath);
  db.pragma('busy_timeout = 5000');
  return db;
}

/** Takes the drain request back (the upgrade was called off): the workers lease again. */
export function cancelDrain(dbPath: string): number {
  if (!existsSync(dbPath)) return 0;
  const db = new Database(dbPath);
  try {
    db.pragma('busy_timeout = 5000');
    return db.prepare('UPDATE worker_heartbeat SET draining = 0').run().changes;
  } finally {
    db.close();
  }
}

/** Jobs per state, read-only, for `prdash status` (works with the service and worker down). */
export function readJobDepth(dbPath: string): Record<string, number> {
  if (!existsSync(dbPath)) return {};
  const db = new Database(dbPath, { readonly: true });
  try {
    const rows = db.prepare('SELECT state, COUNT(*) AS n FROM job GROUP BY state').all() as { state: string; n: number }[];
    return Object.fromEntries(rows.map((r) => [r.state, r.n]));
  } catch {
    return {};
  } finally {
    db.close();
  }
}

/** The local principal (`meta.principal_id`, written when the database is created): the owner of every user-owned row. */
export function readPrincipalId(db: Database.Database): Ulid {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'principal_id'").get() as { value: string } | undefined;
  if (!row) throw new Error('This database has no local principal yet. Run `prdash start`, which creates it.');
  return row.value as Ulid;
}
