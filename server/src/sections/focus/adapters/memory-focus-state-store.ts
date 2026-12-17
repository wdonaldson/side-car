import type { AwayRouteRow, AwayRow, FocusStateStore, FollowUpRow, HideRow, SnoozeRow } from '@prdash/contracts';
import { MAX_AWAY_MS, MAX_NOTE_LENGTH } from '../domain/schema.js';

const copy = <T>(v: T): T => structuredClone(v);
/** Removes, in place, every row the test does not keep. */
function keepWhere<T>(rows: T[], keep: (row: T) => boolean): void {
  const kept = rows.filter(keep);
  rows.splice(0, rows.length, ...kept);
}

/**
 * An in-memory Focus state for tests and `dev:mock`: copies in and out, with the same rules the SQLite tables enforce (one active
 * snooze and hide per subject, one away per owner, a note of 1 to 200 characters, an away of at most 30 days).
 */
export function createMemoryFocusStateStore(): FocusStateStore {
  const snoozes: SnoozeRow[] = [];
  const hides: HideRow[] = [];
  const followUps: FollowUpRow[] = [];
  const aways: AwayRow[] = [];
  const routes: AwayRouteRow[] = [];
  const reject = (message: string): Promise<never> => Promise.reject(new Error(message));

  const activeSnooze = (o: string, k: string): SnoozeRow | undefined => snoozes.find((s) => s.ownerId === o && s.prKey === k && s.wokeAt === null);
  const activeHide = (o: string, subject: string): HideRow | undefined => hides.find((h) => h.ownerId === o && h.subject === subject && h.clearedAt === null);
  const activeAwayOf = (o: string): AwayRow | undefined => aways.find((a) => a.ownerId === o && a.endedAt === null);

  const end = (o: string, k: string, at: number, reason: SnoozeRow['wokeReason']): Promise<SnoozeRow | undefined> => {
    const row = activeSnooze(o, k);
    if (row === undefined) return Promise.resolve(undefined);
    row.wokeAt = at;
    row.wokeReason = reason;
    return Promise.resolve(copy(row));
  };

  return {
    snooze(row) {
      if ((row.untilKind === 'for-hours' || row.untilKind === 'tomorrow') && row.wakeAt === null) return reject(`${row.untilKind} needs a wake time`);
      const existing = activeSnooze(row.ownerId, row.prKey);
      if (existing !== undefined) return Promise.resolve({ row: copy(existing), created: false });
      const saved: SnoozeRow = { ...copy(row), wokeAt: null, wokeReason: null };
      snoozes.push(saved);
      return Promise.resolve({ row: copy(saved), created: true });
    },
    unsnooze: (o, k, at) => end(o, k, at, 'undo'),
    wake: (o, k, at, reason) => end(o, k, at, reason),
    activeSnoozes: (o) => Promise.resolve(copy(snoozes.filter((s) => s.ownerId === o && s.wokeAt === null).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)))),

    hide(row) {
      if (!row.subject.startsWith('pr:') && !row.subject.startsWith('alert:')) return reject('a hide subject is pr:<key> or alert:<id>');
      if (row.untilAt <= row.createdAt) return reject('a hide must end after it starts');
      const existing = activeHide(row.ownerId, row.subject);
      // A hide whose hour has passed is not holding, so hiding again starts a new one.
      if (existing !== undefined && existing.untilAt > row.createdAt) return Promise.resolve({ row: copy(existing), created: false });
      if (existing !== undefined) existing.clearedAt = existing.untilAt;
      const saved: HideRow = { ...copy(row), clearedAt: null };
      hides.push(saved);
      return Promise.resolve({ row: copy(saved), created: true });
    },
    unhide(o, subject, at) {
      const row = activeHide(o, subject);
      if (row === undefined) return Promise.resolve(false);
      row.clearedAt = at;
      return Promise.resolve(true);
    },
    activeHides: (o, now) => Promise.resolve(copy(hides.filter((h) => h.ownerId === o && h.clearedAt === null && h.untilAt > now).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)))),
    expireHides(o, now) {
      const passed = hides.filter((h) => h.ownerId === o && h.clearedAt === null && h.untilAt <= now);
      for (const h of passed) h.clearedAt = h.untilAt;
      return Promise.resolve(passed.length);
    },

    addFollowUp(row) {
      if (row.note.length < 1 || row.note.length > MAX_NOTE_LENGTH) return reject(`a note is 1 to ${MAX_NOTE_LENGTH} characters`);
      const saved: FollowUpRow = { ...copy(row), doneAt: null };
      followUps.push(saved);
      return Promise.resolve(copy(saved));
    },
    completeFollowUp(o, id, at) {
      const row = followUps.find((f) => f.ownerId === o && f.id === id && f.doneAt === null);
      if (row === undefined) return Promise.resolve(false);
      row.doneAt = at;
      return Promise.resolve(true);
    },
    followUps: (o) =>
      Promise.resolve(copy(followUps.filter((f) => f.ownerId === o && f.doneAt === null).sort((a, b) => Number(a.dueAt === null) - Number(b.dueAt === null) || (a.dueAt ?? 0) - (b.dueAt ?? 0) || a.createdAt - b.createdAt || a.id.localeCompare(b.id)))),

    startAway(row) {
      if (row.untilAt <= row.startedAt || row.untilAt - row.startedAt > MAX_AWAY_MS) return reject('an away ends after it starts and within 30 days');
      const active = activeAwayOf(row.ownerId);
      if (active !== undefined) return Promise.resolve({ ok: false, reason: 'already-away', active: copy(active) });
      const saved: AwayRow = { ...copy(row), endedAt: null, endedBy: null };
      aways.push(saved);
      return Promise.resolve({ ok: true, row: copy(saved) });
    },
    endAway(o, at, by) {
      const row = activeAwayOf(o);
      if (row === undefined) return Promise.resolve(undefined);
      row.endedAt = at;
      row.endedBy = by;
      return Promise.resolve(copy(row));
    },
    activeAway: (o) => Promise.resolve(copy(activeAwayOf(o))),
    setAwayBackup(o, backupPersonId) {
      const row = activeAwayOf(o);
      if (row === undefined) return Promise.resolve(undefined);
      row.backupPersonId = backupPersonId;
      return Promise.resolve(copy(row));
    },
    markRouted(row) {
      if (routes.some((r) => r.awayId === row.awayId && r.prKey === row.prKey)) return Promise.resolve(false);
      if (!aways.some((a) => a.id === row.awayId)) return reject('no such away');
      routes.push(copy(row));
      return Promise.resolve(true);
    },
    routed: (awayId) => Promise.resolve(copy(routes.filter((r) => r.awayId === awayId).sort((a, b) => a.routedAt - b.routedAt || a.prKey.localeCompare(b.prKey)))),

    forgetPrs(prKeys) {
      const keys = new Set(prKeys);
      const before = snoozes.length + hides.length + routes.length;
      keepWhere(snoozes, (s) => !keys.has(s.prKey));
      keepWhere(hides, (h) => !(h.subject.startsWith('pr:') && keys.has(h.subject.slice(3))));
      keepWhere(routes, (r) => !keys.has(r.prKey));
      let cleared = 0;
      for (const f of followUps) {
        if (f.prKey !== null && keys.has(f.prKey)) {
          f.prKey = null;
          cleared++;
        }
      }
      return Promise.resolve(before - (snoozes.length + hides.length + routes.length) + cleared);
    },
  };
}
