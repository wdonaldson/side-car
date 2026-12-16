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
  return {
    register(instanceId: Ulid, pid: number, appVersion: string): void {
      const t = now();
      insert.run(instanceId, pid, t, t, appVersion);
    },
    beat(instanceId: Ulid): void {
      beat.run(now(), instanceId);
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
