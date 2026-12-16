import type { JobState, Ulid } from '@prdash/contracts';
import type Database from 'better-sqlite3';
import { HELD_STATES, OPEN_STATES, READY_STATES, type JobPatch, type JobRow, type JobStore, type JobTx } from '../domain/job-store.js';

interface Raw {
  id: string; kind: string; payload_version: number; payload: string; dedupe_key: string | null; principal_id: string;
  state: string; reason: string | null; not_before: number; priority: number; attempt: number; interruptions: number;
  max_attempts: number; lease_owner: string | null; lease_expires_at: number | null; child_pid: number | null;
  child_started_at: number | null; correlation: string; created_at: number; updated_at: number;
}

const COLUMNS: Record<keyof Omit<JobRow, 'id'>, string> = {
  kind: 'kind', payloadVersion: 'payload_version', payload: 'payload', dedupeKey: 'dedupe_key', principalId: 'principal_id',
  state: 'state', reason: 'reason', notBefore: 'not_before', priority: 'priority', attempt: 'attempt', interruptions: 'interruptions',
  maxAttempts: 'max_attempts', leaseOwner: 'lease_owner', leaseExpiresAt: 'lease_expires_at', childPid: 'child_pid',
  childStartedAt: 'child_started_at', correlation: 'correlation', createdAt: 'created_at', updatedAt: 'updated_at',
};

const toRow = (r: Raw): JobRow => ({
  id: r.id as Ulid, kind: r.kind, payloadVersion: r.payload_version, payload: r.payload, dedupeKey: r.dedupe_key,
  principalId: r.principal_id as Ulid, state: r.state as JobState, reason: r.reason, notBefore: r.not_before, priority: r.priority,
  attempt: r.attempt, interruptions: r.interruptions, maxAttempts: r.max_attempts, leaseOwner: r.lease_owner,
  leaseExpiresAt: r.lease_expires_at, childPid: r.child_pid, childStartedAt: r.child_started_at, correlation: r.correlation,
  createdAt: r.created_at, updatedAt: r.updated_at,
});

const marks = (xs: readonly unknown[]): string => xs.map(() => '?').join(', ');
const OPEN = `(${marks(OPEN_STATES)})`;

/** The job queue's store over the `job` table. Leasing runs in `BEGIN IMMEDIATE`, so two connections never get the same job. */
export function createSqliteJobStore(db: Database.Database): JobStore {
  const insert = db.prepare(
    `INSERT INTO job (id, kind, payload_version, payload, dedupe_key, principal_id, state, reason, not_before, priority, attempt, interruptions,
       max_attempts, lease_owner, lease_expires_at, child_pid, child_started_at, correlation, created_at, updated_at)
     VALUES (@id, @kind, @payload_version, @payload, @dedupe_key, @principal_id, @state, @reason, @not_before, @priority, @attempt, @interruptions,
       @max_attempts, @lease_owner, @lease_expires_at, @child_pid, @child_started_at, @correlation, @created_at, @updated_at)`,
  );
  const get = db.prepare('SELECT * FROM job WHERE id = ?');
  const byDedupe = db.prepare(`SELECT * FROM job WHERE dedupe_key = ? AND state IN ${OPEN}`);
  const expired = db.prepare(`SELECT * FROM job WHERE state IN (${marks(HELD_STATES)}) AND lease_expires_at IS NOT NULL AND lease_expires_at <= ? ORDER BY created_at, id`);
  const byPrefix = db.prepare(`SELECT * FROM job WHERE state IN ${OPEN} AND dedupe_key IS NOT NULL AND substr(dedupe_key, 1, length(?)) = ? ORDER BY created_at, id`);

  const tx: JobTx = {
    insert(row) {
      insert.run({
        id: row.id, kind: row.kind, payload_version: row.payloadVersion, payload: row.payload, dedupe_key: row.dedupeKey, principal_id: row.principalId,
        state: row.state, reason: row.reason, not_before: row.notBefore, priority: row.priority, attempt: row.attempt, interruptions: row.interruptions,
        max_attempts: row.maxAttempts, lease_owner: row.leaseOwner, lease_expires_at: row.leaseExpiresAt, child_pid: row.childPid,
        child_started_at: row.childStartedAt, correlation: row.correlation, created_at: row.createdAt, updated_at: row.updatedAt,
      });
    },
    get: (id) => {
      const r = get.get(id) as Raw | undefined;
      return r && toRow(r);
    },
    update(id, patch: JobPatch) {
      const entries = Object.entries(patch) as [keyof typeof COLUMNS, unknown][];
      if (entries.length === 0) return;
      const sets = entries.map(([k]) => `${COLUMNS[k]} = ?`).join(', ');
      const result = db.prepare(`UPDATE job SET ${sets} WHERE id = ?`).run(...entries.map(([, v]) => v), id);
      if (result.changes === 0) throw new Error(`Unknown job ${id}.`);
    },
    findOpenByDedupe: (key) => {
      const r = byDedupe.get(key, ...OPEN_STATES) as Raw | undefined;
      return r && toRow(r);
    },
    nextReady: (kinds, now) => tx.readyList(kinds, now, 1)[0],
    readyList(kinds, now, limit) {
      if (kinds.length === 0) return [];
      return (
        db
          .prepare(
            `SELECT * FROM job WHERE state IN (${marks(READY_STATES)}) AND not_before <= ? AND kind IN (${marks(kinds)})
             ORDER BY priority, not_before, created_at, id LIMIT ?`,
          )
          .all(...READY_STATES, now, ...kinds, limit) as Raw[]
      ).map(toRow);
    },
    expiredLeases: (now) => (expired.all(...HELD_STATES, now) as Raw[]).map(toRow),
    held: () => (db.prepare(`SELECT * FROM job WHERE state IN (${marks(HELD_STATES)}) ORDER BY created_at, id`).all(...HELD_STATES) as Raw[]).map(toRow),
    openByDedupePrefix: (prefix) => (byPrefix.all(...OPEN_STATES, prefix, prefix) as Raw[]).map(toRow),
    list: (f) => {
      const where = [f.state === undefined ? '' : 'state = @state', f.kind === undefined ? '' : 'kind = @kind'].filter(Boolean).join(' AND ');
      const params: Record<string, unknown> = {};
      if (f.state !== undefined) params['state'] = f.state;
      if (f.kind !== undefined) params['kind'] = f.kind;
      return (db.prepare(`SELECT * FROM job ${where ? `WHERE ${where}` : ''} ORDER BY created_at, id`).all(params) as Raw[]).map(toRow);
    },
  };

  return {
    immediate: <T>(fn: (t: JobTx) => T): T => db.transaction(fn).immediate(tx),
    read: <T>(fn: (t: JobTx) => T): T => fn(tx),
  };
}
