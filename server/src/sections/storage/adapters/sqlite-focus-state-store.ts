import type {
  AwayEndedBy, AwayRouteRow, AwayRow, FocusStateStore, FollowUpOrigin, FollowUpRow, HideRow, SnoozeRow, SnoozeUntil, SnoozeWakeReason,
} from '@prdash/contracts';
import type Database from 'better-sqlite3';
import { promisified, type Sync } from './as-promise.js';

interface RawSnooze {
  id: string; owner_id: string; pr_key: string; until_kind: string; wake_at: number | null; base_head_sha: string | null; since_seq: number;
  created_at: number; woke_at: number | null; woke_reason: string | null;
}
interface RawHide { id: string; owner_id: string; subject: string; until_at: number; created_at: number; cleared_at: number | null }
interface RawFollowUp { id: string; owner_id: string; pr_key: string | null; note: string; due_at: number | null; origin: string; created_at: number; done_at: number | null }
interface RawAway { id: string; owner_id: string; started_at: number; until_at: number; backup_person_id: string; ended_at: number | null; ended_by: string | null }
interface RawRoute { away_id: string; pr_key: string; routed_at: number; action_id: string }

const toSnooze = (r: RawSnooze): SnoozeRow => ({
  id: r.id, ownerId: r.owner_id, prKey: r.pr_key, untilKind: r.until_kind as SnoozeUntil, wakeAt: r.wake_at, baseHeadSha: r.base_head_sha,
  sinceSeq: r.since_seq, createdAt: r.created_at, wokeAt: r.woke_at, wokeReason: r.woke_reason as SnoozeWakeReason | null,
});
const toHide = (r: RawHide): HideRow => ({ id: r.id, ownerId: r.owner_id, subject: r.subject, untilAt: r.until_at, createdAt: r.created_at, clearedAt: r.cleared_at });
const toFollowUp = (r: RawFollowUp): FollowUpRow => ({
  id: r.id, ownerId: r.owner_id, prKey: r.pr_key, note: r.note, dueAt: r.due_at, origin: r.origin as FollowUpOrigin, createdAt: r.created_at, doneAt: r.done_at,
});
const toAway = (r: RawAway): AwayRow => ({
  id: r.id, ownerId: r.owner_id, startedAt: r.started_at, untilAt: r.until_at, backupPersonId: r.backup_person_id, endedAt: r.ended_at, endedBy: r.ended_by as AwayEndedBy | null,
});
const toRoute = (r: RawRoute): AwayRouteRow => ({ awayId: r.away_id, prKey: r.pr_key, routedAt: r.routed_at, actionId: r.action_id });

/** The Focus state over its five tables (F03 T003). The table text is owned by `focus`; the SQL is migration 14. */
export function createSqliteFocusStateStore(db: Database.Database): FocusStateStore {
  return promisified<FocusStateStore>(createSqliteFocusStateTx(db));
}

/** The same store, synchronous: what a unit of work hands out, so its writes join the unit's transaction. */
export function createSqliteFocusStateTx(db: Database.Database): Sync<FocusStateStore> {
  const activeSnooze = db.prepare('SELECT * FROM snooze WHERE owner_id = ? AND pr_key = ? AND woke_at IS NULL');
  const insertSnooze = db.prepare(
    `INSERT INTO snooze (id, owner_id, pr_key, until_kind, wake_at, base_head_sha, since_seq, created_at)
     VALUES (@id, @ownerId, @prKey, @untilKind, @wakeAt, @baseHeadSha, @sinceSeq, @createdAt)`,
  );
  const endSnooze = db.prepare('UPDATE snooze SET woke_at = ?, woke_reason = ? WHERE owner_id = ? AND pr_key = ? AND woke_at IS NULL');
  const snoozeById = db.prepare('SELECT * FROM snooze WHERE id = ?');
  const activeSnoozes = db.prepare('SELECT * FROM snooze WHERE owner_id = ? AND woke_at IS NULL ORDER BY created_at, id');

  const activeHide = db.prepare('SELECT * FROM hide WHERE owner_id = ? AND subject = ? AND cleared_at IS NULL');
  const insertHide = db.prepare('INSERT INTO hide (id, owner_id, subject, until_at, created_at) VALUES (@id, @ownerId, @subject, @untilAt, @createdAt)');
  const clearHide = db.prepare('UPDATE hide SET cleared_at = ? WHERE owner_id = ? AND subject = ? AND cleared_at IS NULL');
  const holdingHides = db.prepare('SELECT * FROM hide WHERE owner_id = ? AND cleared_at IS NULL AND until_at > ? ORDER BY created_at, id');
  const expireOne = db.prepare('UPDATE hide SET cleared_at = ? WHERE owner_id = ? AND subject = ? AND cleared_at IS NULL');
  const expireHides = db.prepare('UPDATE hide SET cleared_at = until_at WHERE owner_id = ? AND cleared_at IS NULL AND until_at <= ?');

  const insertFollowUp = db.prepare(
    'INSERT INTO follow_up (id, owner_id, pr_key, note, due_at, origin, created_at) VALUES (@id, @ownerId, @prKey, @note, @dueAt, @origin, @createdAt)',
  );
  const doneFollowUp = db.prepare('UPDATE follow_up SET done_at = ? WHERE owner_id = ? AND id = ? AND done_at IS NULL');
  const openFollowUps = db.prepare('SELECT * FROM follow_up WHERE owner_id = ? AND done_at IS NULL ORDER BY due_at IS NULL, due_at, created_at, id');

  const activeAway = db.prepare('SELECT * FROM away_state WHERE owner_id = ? AND ended_at IS NULL');
  const insertAway = db.prepare(
    'INSERT INTO away_state (id, owner_id, started_at, until_at, backup_person_id) VALUES (@id, @ownerId, @startedAt, @untilAt, @backupPersonId)',
  );
  const endAway = db.prepare('UPDATE away_state SET ended_at = ?, ended_by = ? WHERE owner_id = ? AND ended_at IS NULL');
  const setBackup = db.prepare('UPDATE away_state SET backup_person_id = ? WHERE owner_id = ? AND ended_at IS NULL');
  const insertRoute = db.prepare('INSERT OR IGNORE INTO away_route (away_id, pr_key, routed_at, action_id) VALUES (@awayId, @prKey, @routedAt, @actionId)');
  const routes = db.prepare('SELECT * FROM away_route WHERE away_id = ? ORDER BY routed_at, pr_key');

  const one = <T>(stmt: Database.Statement, ...args: unknown[]): T | undefined => stmt.get(...args) as T | undefined;

  return {
    snooze(row) {
      const existing = one<RawSnooze>(activeSnooze, row.ownerId, row.prKey);
      if (existing !== undefined) return { row: toSnooze(existing), created: false };
      insertSnooze.run(row);
      return { row: toSnooze(one<RawSnooze>(snoozeById, row.id) as RawSnooze), created: true };
    },
    unsnooze: (ownerId, prKey, at) => end(ownerId, prKey, at, 'undo'),
    wake: (ownerId, prKey, at, reason) => end(ownerId, prKey, at, reason),
    activeSnoozes: (ownerId) => (activeSnoozes.all(ownerId) as RawSnooze[]).map(toSnooze),

    hide(row) {
      const existing = one<RawHide>(activeHide, row.ownerId, row.subject);
      // A hide whose hour has passed is not holding, so hiding again starts a new one; it is cleared here, not left to block it.
      if (existing !== undefined && existing.until_at > row.createdAt) return { row: toHide(existing), created: false };
      if (existing !== undefined) expireOne.run(existing.until_at, row.ownerId, row.subject);
      insertHide.run(row);
      return { row: { ...row, clearedAt: null }, created: true };
    },
    unhide: (ownerId, subject, at) => clearHide.run(at, ownerId, subject).changes > 0,
    activeHides: (ownerId, now) => (holdingHides.all(ownerId, now) as RawHide[]).map(toHide),
    expireHides: (ownerId, now) => expireHides.run(ownerId, now).changes,

    addFollowUp(row) {
      insertFollowUp.run(row);
      return { ...row, doneAt: null };
    },
    completeFollowUp: (ownerId, id, at) => doneFollowUp.run(at, ownerId, id).changes > 0,
    followUps: (ownerId) => (openFollowUps.all(ownerId) as RawFollowUp[]).map(toFollowUp),

    startAway(row) {
      const active = one<RawAway>(activeAway, row.ownerId);
      if (active !== undefined) return { ok: false, reason: 'already-away', active: toAway(active) };
      insertAway.run(row);
      return { ok: true, row: { ...row, endedAt: null, endedBy: null } };
    },
    endAway(ownerId, at, by) {
      const active = one<RawAway>(activeAway, ownerId);
      if (active === undefined) return undefined;
      endAway.run(at, by, ownerId);
      return { ...toAway(active), endedAt: at, endedBy: by };
    },
    activeAway(ownerId) {
      const active = one<RawAway>(activeAway, ownerId);
      return active === undefined ? undefined : toAway(active);
    },
    setAwayBackup(ownerId, backupPersonId) {
      if (setBackup.run(backupPersonId, ownerId).changes === 0) return undefined;
      return toAway(one<RawAway>(activeAway, ownerId) as RawAway);
    },
    markRouted: (row) => insertRoute.run(row).changes > 0,
    routed: (awayId) => (routes.all(awayId) as RawRoute[]).map(toRoute),

    forgetPrs(prKeys) {
      let n = 0;
      db.transaction(() => {
        for (const key of prKeys) {
          n += db.prepare('DELETE FROM snooze WHERE pr_key = ?').run(key).changes;
          n += db.prepare('DELETE FROM hide WHERE subject = ?').run(`pr:${key}`).changes;
          n += db.prepare('UPDATE follow_up SET pr_key = NULL WHERE pr_key = ?').run(key).changes;
          n += db.prepare('DELETE FROM away_route WHERE pr_key = ?').run(key).changes;
        }
      })();
      return n;
    },
  };

  function end(ownerId: string, prKey: string, at: number, reason: SnoozeWakeReason): SnoozeRow | undefined {
    const active = one<RawSnooze>(activeSnooze, ownerId, prKey);
    if (active === undefined) return undefined;
    endSnooze.run(at, reason, ownerId, prKey);
    return { ...toSnooze(active), wokeAt: at, wokeReason: reason };
  }
}
