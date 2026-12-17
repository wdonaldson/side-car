// The persistence port for Focus's local state (F03, specs/003-focus/data-model.md): snoozes, one-hour hides, follow-ups, away
// mode and the mark that a held request was routed. Types only. It lives here, not in `focus`, so the SQLite adapter in
// `storage` (tier 1) can implement it without importing another section (ADR-0010). Nothing here is the Focus list itself: that
// is derived on read. No row holds a credential; a follow-up note is the user's own words, local, and never logged.

export const FOCUS_STATE_STORE_CONTRACT_VERSION = '1.0.0';

/** The epic's five snooze choices. `for-hours` is always 4 hours; `tomorrow` is the next business day at `focus.morningHour`. */
export type SnoozeUntil = 'author-push' | 'checks-pass' | 'reply-to-me' | 'for-hours' | 'tomorrow';

/** Why a snooze ended. `fallback`: the checks never ran, so the time decided. `closed`: the PR merged or closed. */
export type SnoozeWakeReason = 'event' | 'time' | 'fallback' | 'undo' | 'closed';

export interface SnoozeRow {
  id: string;
  ownerId: string;
  prKey: string;
  untilKind: SnoozeUntil;
  /** Set for `for-hours` and `tomorrow`; for `checks-pass` it is the fallback deadline; null for `author-push` and `reply-to-me`. */
  wakeAt: number | null;
  /** The head the user saw; `author-push` wakes on a push that moves it. */
  baseHeadSha: string | null;
  /** The event-log `seq` at the click: only later events can wake the row. */
  sinceSeq: number;
  createdAt: number;
  /** Null while the snooze holds. */
  wokeAt: number | null;
  wokeReason: SnoozeWakeReason | null;
}
export type NewSnooze = Omit<SnoozeRow, 'wokeAt' | 'wokeReason'>;

/** A PR (`pr:<pr_key>`) or a system item (`alert:<alert id>`) hidden for an hour. */
export interface HideRow {
  id: string;
  ownerId: string;
  subject: string;
  /** Created plus one hour. */
  untilAt: number;
  createdAt: number;
  /** Null while hidden; set by expiry, "Unhide" or the PR closing. */
  clearedAt: number | null;
}
export type NewHide = Omit<HideRow, 'clearedAt'>;

export type FollowUpOrigin = 'remind-me' | 'not-me';

export interface FollowUpRow {
  id: string;
  ownerId: string;
  /** A reminder may be about no PR. */
  prKey: string | null;
  /** The user's own words, at most 200 characters. Rendered as text, never logged. */
  note: string;
  dueAt: number | null;
  origin: FollowUpOrigin;
  createdAt: number;
  /** Null until Done. */
  doneAt: number | null;
}
export type NewFollowUp = Omit<FollowUpRow, 'doneAt'>;

export type AwayEndedBy = 'user' | 'expired';

export interface AwayRow {
  id: string;
  ownerId: string;
  startedAt: number;
  /** After `startedAt` and at most 30 days later. */
  untilAt: number;
  /** A `person` in the directory; changeable while away. */
  backupPersonId: string;
  /** Null while away. */
  endedAt: number | null;
  endedBy: AwayEndedBy | null;
}
export type NewAway = Omit<AwayRow, 'endedAt' | 'endedBy'>;

/** The mark that a held request was routed to the backup. The reviewer change itself is `actions`' write. */
export interface AwayRouteRow {
  awayId: string;
  prKey: string;
  routedAt: number;
  /** The id `actions` minted for that click. */
  actionId: string;
}

export type StartAwayResult =
  | { ok: true; row: AwayRow }
  /** One active away per owner. */
  | { ok: false; reason: 'already-away'; active: AwayRow };

export interface FocusStateStore {
  /** Snoozes a PR. A second snooze while one holds changes nothing and answers the first (a double click is safe). */
  snooze(row: NewSnooze): Promise<{ row: SnoozeRow; created: boolean }>;
  /** Undo: ends the active snooze with `undo`. The row is kept. Undefined when none holds. */
  unsnooze(ownerId: string, prKey: string, at: number): Promise<SnoozeRow | undefined>;
  /** Ends the active snooze with the reason the wake function decided. Undefined when none holds. */
  wake(ownerId: string, prKey: string, at: number, reason: Exclude<SnoozeWakeReason, 'undo'>): Promise<SnoozeRow | undefined>;
  /** The snoozes still holding, oldest first. */
  activeSnoozes(ownerId: string): Promise<SnoozeRow[]>;

  /** Hides a subject for an hour. A second hide while one holds changes nothing and answers the first. */
  hide(row: NewHide): Promise<{ row: HideRow; created: boolean }>;
  /** "Unhide". False when the subject was not hidden. */
  unhide(ownerId: string, subject: string, at: number): Promise<boolean>;
  /** The hides still holding at `now`: not cleared, and `untilAt` after `now`. */
  activeHides(ownerId: string, now: number): Promise<HideRow[]>;
  /** Marks every hide whose hour has passed as cleared. Returns how many. */
  expireHides(ownerId: string, now: number): Promise<number>;

  addFollowUp(row: NewFollowUp): Promise<FollowUpRow>;
  /** "Done". False when it was done already or does not exist. */
  completeFollowUp(ownerId: string, id: string, at: number): Promise<boolean>;
  /** Open follow-ups, soonest due first (no due date last), then oldest first. */
  followUps(ownerId: string): Promise<FollowUpRow[]>;

  startAway(row: NewAway): Promise<StartAwayResult>;
  /** "I'm back", or expiry. Undefined when the owner was not away. */
  endAway(ownerId: string, at: number, by: AwayEndedBy): Promise<AwayRow | undefined>;
  activeAway(ownerId: string): Promise<AwayRow | undefined>;
  /** Changes the backup of the active away. Undefined when the owner is not away. */
  setAwayBackup(ownerId: string, backupPersonId: string): Promise<AwayRow | undefined>;
  /** Marks a held request routed. False when it was marked already (the list does not offer the click twice). */
  markRouted(row: AwayRouteRow): Promise<boolean>;
  routed(awayId: string): Promise<AwayRouteRow[]>;

  /** Deleting a source removes its PR keys from all four tables (the follow-up keeps its note with no PR). Returns rows touched. */
  forgetPrs(prKeys: readonly string[]): Promise<number>;
}
