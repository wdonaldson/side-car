// The tables the focus section owns (F03 T003, specs/003-focus/data-model.md): the user's local Focus state. The port types are
// in @prdash/contracts (focus-state-store.ts) so the SQLite adapter in `storage` can implement them; this section ships the table
// text and the in-memory adapter. A test keeps the text equal to the migration. The Focus list itself has no table: it is
// derived on read. No column holds a credential, a locator or PR text; `follow_up.note` is the user's own words and is never logged.

export const FOCUS_TABLES = ['snooze', 'hide', 'follow_up', 'away_state', 'away_route'] as const;

/** Times are epoch milliseconds. 30 days is the longest away. */
export const MAX_AWAY_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_NOTE_LENGTH = 200;

/**
 * A PR is in at most one active snooze and one active hide, and an owner is away at most once at a time: partial unique indexes
 * say so. A snooze that ends is kept (Undo and History read it). Source removal is `forgetPrs`, not a foreign key, because a
 * `hide` subject may be an alert and a follow-up may name no PR.
 */
export const FOCUS_SCHEMA = `CREATE TABLE snooze (
  id            TEXT PRIMARY KEY,
  owner_id      TEXT NOT NULL,
  pr_key        TEXT NOT NULL,
  until_kind    TEXT NOT NULL CHECK (until_kind IN ('author-push','checks-pass','reply-to-me','for-hours','tomorrow')),
  wake_at       INTEGER,
  base_head_sha TEXT,
  since_seq     INTEGER NOT NULL CHECK (since_seq >= 0),
  created_at    INTEGER NOT NULL,
  woke_at       INTEGER,
  woke_reason   TEXT CHECK (woke_reason IS NULL OR woke_reason IN ('event','time','fallback','undo','closed')),
  CHECK ((woke_at IS NULL) = (woke_reason IS NULL)),
  CHECK (until_kind NOT IN ('for-hours','tomorrow') OR wake_at IS NOT NULL)
);
CREATE UNIQUE INDEX snooze_one_active ON snooze(owner_id, pr_key) WHERE woke_at IS NULL;
CREATE INDEX snooze_by_pr ON snooze(pr_key);
CREATE TABLE hide (
  id         TEXT PRIMARY KEY,
  owner_id   TEXT NOT NULL,
  subject    TEXT NOT NULL CHECK (subject LIKE 'pr:%' OR subject LIKE 'alert:%'),
  until_at   INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  cleared_at INTEGER,
  CHECK (until_at > created_at)
);
CREATE UNIQUE INDEX hide_one_active ON hide(owner_id, subject) WHERE cleared_at IS NULL;
CREATE TABLE follow_up (
  id         TEXT PRIMARY KEY,
  owner_id   TEXT NOT NULL,
  pr_key     TEXT,
  note       TEXT NOT NULL CHECK (length(note) BETWEEN 1 AND 200),
  due_at     INTEGER,
  origin     TEXT NOT NULL CHECK (origin IN ('remind-me','not-me')),
  created_at INTEGER NOT NULL,
  done_at    INTEGER
);
CREATE INDEX follow_up_open ON follow_up(owner_id) WHERE done_at IS NULL;
CREATE TABLE away_state (
  id               TEXT PRIMARY KEY,
  owner_id         TEXT NOT NULL,
  started_at       INTEGER NOT NULL,
  until_at         INTEGER NOT NULL,
  backup_person_id TEXT NOT NULL,
  ended_at         INTEGER,
  ended_by         TEXT CHECK (ended_by IS NULL OR ended_by IN ('user','expired')),
  CHECK (until_at > started_at AND until_at - started_at <= 2592000000),
  CHECK ((ended_at IS NULL) = (ended_by IS NULL))
);
CREATE UNIQUE INDEX away_one_active ON away_state(owner_id) WHERE ended_at IS NULL;
CREATE TABLE away_route (
  away_id   TEXT NOT NULL REFERENCES away_state(id) ON DELETE CASCADE,
  pr_key    TEXT NOT NULL,
  routed_at INTEGER NOT NULL,
  action_id TEXT NOT NULL,
  PRIMARY KEY (away_id, pr_key)
);`;
