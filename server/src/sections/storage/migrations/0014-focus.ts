import type { Migration } from '@prdash/contracts';

/**
 * The `focus` tables (F03 T003): snooze, hide, follow_up, away_state and away_route. The focus section's FOCUS_SCHEMA is this
 * text; a test keeps the two equal.
 */
export const FOCUS_V14 = `CREATE TABLE snooze (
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

/** Migration 14, of the focus section (ADR-0010, ADR-0025: one file per migration; `index.ts` is generated from this folder). */
export const migration: Migration = { version: 14, section: 'focus', up: FOCUS_V14 };
