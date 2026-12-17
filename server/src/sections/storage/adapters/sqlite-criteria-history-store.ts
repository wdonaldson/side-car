import type { AppendResult, CriteriaHistoryStore, CriterionAction, CriterionSeenRow, CriterionVersionRow } from '@prdash/contracts';
import type Database from 'better-sqlite3';
import { promisified, type Sync } from './as-promise.js';

interface RawVersion {
  id: string; owner_id: string; scope_key: string; criterion_id: string; version: number; value: string; action: string;
  restored_from: number | null; saved_at: number; saved_by: string;
}
interface RawSeen { owner_id: string; scope_key: string; criterion_id: string; first_evaluated_at: number; last_matched_at: number | null; version: number }

const toVersion = (r: RawVersion): CriterionVersionRow => ({
  id: r.id, ownerId: r.owner_id, scopeKey: r.scope_key, criterionId: r.criterion_id, version: r.version, value: r.value,
  action: r.action as CriterionAction, restoredFrom: r.restored_from, savedAt: r.saved_at, savedBy: r.saved_by,
});
const toSeen = (r: RawSeen): CriterionSeenRow => ({
  ownerId: r.owner_id, scopeKey: r.scope_key, criterionId: r.criterion_id, firstEvaluatedAt: r.first_evaluated_at, lastMatchedAt: r.last_matched_at, version: r.version,
});

/** The criterion history over its two tables (F17 T009). The table text is owned by `criteria`; the SQL is migration 12. */
export function createSqliteCriteriaHistoryStore(db: Database.Database): CriteriaHistoryStore {
  return promisified<CriteriaHistoryStore>(createSqliteCriteriaHistoryTx(db));
}

/** The same store, synchronous: what a unit of work hands out, so its writes join the unit's transaction. */
export function createSqliteCriteriaHistoryTx(db: Database.Database): Sync<CriteriaHistoryStore> {
  const latestVersion = db.prepare('SELECT MAX(version) AS v FROM criterion_version WHERE owner_id = ? AND criterion_id = ? AND scope_key = ?');
  const insert = db.prepare(
    `INSERT INTO criterion_version (id, owner_id, scope_key, criterion_id, version, value, action, restored_from, saved_at, saved_by)
     VALUES (@id, @ownerId, @scopeKey, @criterionId, @version, @value, @action, @restoredFrom, @savedAt, @savedBy)`,
  );
  const list = db.prepare('SELECT * FROM criterion_version WHERE owner_id = ? AND criterion_id = ? AND scope_key = ? ORDER BY version DESC');
  const latest = db.prepare('SELECT * FROM criterion_version WHERE owner_id = ? AND criterion_id = ? AND scope_key = ? ORDER BY version DESC LIMIT 1');
  const seen = db.prepare('SELECT * FROM criterion_seen WHERE owner_id = ? AND scope_key = ? ORDER BY criterion_id');
  const getSeen = db.prepare('SELECT * FROM criterion_seen WHERE owner_id = ? AND scope_key = ? AND criterion_id = ?');
  const putSeen = db.prepare(
    `INSERT INTO criterion_seen (owner_id, scope_key, criterion_id, first_evaluated_at, last_matched_at, version)
     VALUES (@ownerId, @scopeKey, @criterionId, @firstEvaluatedAt, @lastMatchedAt, @version)
     ON CONFLICT (owner_id, scope_key, criterion_id) DO UPDATE SET last_matched_at = excluded.last_matched_at, version = excluded.version`,
  );

  return {
    append(row, expectedLatest): AppendResult {
      // The check and the insert are one step: a unit of work runs them in one transaction, and the unique key refuses a race.
      const current = (latestVersion.get(row.ownerId, row.criterionId, row.scopeKey) as { v: number | null }).v ?? 0;
      if (current !== expectedLatest) return { ok: false, reason: 'stale', latest: current };
      const version = current + 1;
      insert.run({ ...row, version });
      return { ok: true, row: { ...row, version } };
    },
    list: (ownerId, criterionId, scopeKey) => (list.all(ownerId, criterionId, scopeKey) as RawVersion[]).map(toVersion),
    latest(ownerId, criterionId, scopeKey) {
      const r = latest.get(ownerId, criterionId, scopeKey) as RawVersion | undefined;
      return r === undefined ? undefined : toVersion(r);
    },
    seen: (ownerId, scopeKey) => (seen.all(ownerId, scopeKey) as RawSeen[]).map(toSeen),
    markSeen({ ownerId, scopeKey, criterionId, at, matched, version }) {
      const before = getSeen.get(ownerId, scopeKey, criterionId) as RawSeen | undefined;
      if (before === undefined) {
        putSeen.run({ ownerId, scopeKey, criterionId, firstEvaluatedAt: at, lastMatchedAt: matched ? at : null, version });
        return true;
      }
      const lastMatchedAt = matched ? Math.max(before.last_matched_at ?? 0, at) : before.last_matched_at;
      if (lastMatchedAt === before.last_matched_at && version === before.version) return false;
      putSeen.run({ ownerId, scopeKey, criterionId, firstEvaluatedAt: before.first_evaluated_at, lastMatchedAt, version });
      return true;
    },
  };
}
