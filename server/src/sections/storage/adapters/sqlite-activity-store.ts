import type { ActivityFilter, ActivityKind, ActivityRow, ActivityStore } from '@prdash/contracts';
import type Database from 'better-sqlite3';
import { promisified, type Sync } from './as-promise.js';

interface Raw {
  id: string; owner_id: string; kind: string; at: number; subject: string | null; summary: string; why: string | null;
  action_id: string | null; run_id: string | null; cost_micros: number | null; duration_ms: number | null; correlation: string; data: string;
}

const toRow = (r: Raw): ActivityRow => ({
  id: r.id, ownerId: r.owner_id, kind: r.kind as ActivityKind, at: r.at, subject: r.subject, summary: r.summary, why: r.why,
  actionId: r.action_id, runId: r.run_id, costMicros: r.cost_micros, durationMs: r.duration_ms, correlation: r.correlation, data: r.data,
});

/**
 * The Activity log over the `activity_entry` table. Entries are only ever inserted, and retention deletes. A write on the
 * connection the job queue is using, inside its transaction, becomes part of that transaction.
 */
export function createSqliteActivityStore(db: Database.Database): ActivityStore {
  return promisified<ActivityStore>(createSqliteActivityTx(db));
}

/** The same store, synchronous: what a unit of work hands out, so its writes join the unit's transaction. */
export function createSqliteActivityTx(db: Database.Database): Sync<ActivityStore> {
  const insert = db.prepare(
    `INSERT INTO activity_entry (id, owner_id, kind, at, subject, summary, why, action_id, run_id, cost_micros, duration_ms, correlation, data)
     VALUES (@id, @ownerId, @kind, @at, @subject, @summary, @why, @actionId, @runId, @costMicros, @durationMs, @correlation, @data)`,
  );
  const prune = db.prepare(`DELETE FROM activity_entry WHERE owner_id = ? AND at < CASE WHEN kind = 'post' THEN ? ELSE ? END`);

  return {
    append: (row) => {
      try {
        insert.run(row);
      } catch (e) {
        if (e instanceof Error && 'code' in e && String((e as { code: unknown }).code).startsWith('SQLITE_CONSTRAINT')) throw new Error(`activity entry ${row.id} already exists`, { cause: e });
        throw e;
      }
    },

    query: (f: ActivityFilter) => {
      const where = ['owner_id = @ownerId'];
      const params: Record<string, unknown> = { ownerId: f.ownerId, limit: Math.max(0, Math.floor(f.limit)) };
      if (f.kinds !== undefined && f.kinds.length > 0) {
        where.push(`kind IN (${f.kinds.map((_, i) => `@k${i}`).join(', ')})`);
        f.kinds.forEach((k, i) => (params[`k${i}`] = k));
      }
      if (f.subject !== undefined) {
        where.push('subject = @subject');
        params['subject'] = f.subject;
      }
      if (f.from !== undefined) {
        where.push('at >= @from');
        params['from'] = f.from;
      }
      if (f.to !== undefined) {
        where.push('at < @to');
        params['to'] = f.to;
      }
      const sql = `SELECT * FROM activity_entry WHERE ${where.join(' AND ')} ORDER BY at DESC, rowid DESC LIMIT @limit`;
      return (db.prepare(sql).all(params) as Raw[]).map(toRow);
    },

    prune: (ownerId, cutoffs) => prune.run(ownerId, cutoffs.postsBefore, cutoffs.before).changes,
  };
}
