import type { Migration } from '@prdash/contracts';

/**
 * `criterion_version` and `criterion_seen` (criteria, F17 T009): the append-only history of saved criteria and the one fact
 * the editor needs about use. The criteria section's CRITERIA_SCHEMA is this text; a test keeps the two equal.
 */
export const CRITERIA_V13 = `CREATE TABLE criterion_version (
  id            TEXT PRIMARY KEY,
  owner_id      TEXT NOT NULL,
  scope_key     TEXT NOT NULL,
  criterion_id  TEXT NOT NULL,
  version       INTEGER NOT NULL CHECK (version >= 1),
  value         TEXT NOT NULL,
  action        TEXT NOT NULL CHECK (action IN ('save','restore','import','reset','delete','disable')),
  restored_from INTEGER CHECK (restored_from IS NULL OR restored_from >= 1),
  saved_at      INTEGER NOT NULL,
  saved_by      TEXT NOT NULL,
  CHECK ((action = 'restore') = (restored_from IS NOT NULL)),
  UNIQUE (owner_id, criterion_id, scope_key, version)
);
CREATE TRIGGER criterion_version_no_update BEFORE UPDATE ON criterion_version
BEGIN SELECT RAISE(ABORT, 'criterion_version is append-only'); END;
CREATE TRIGGER criterion_version_no_delete BEFORE DELETE ON criterion_version
BEGIN SELECT RAISE(ABORT, 'criterion_version is append-only'); END;
CREATE TABLE criterion_seen (
  owner_id           TEXT NOT NULL,
  scope_key          TEXT NOT NULL,
  criterion_id       TEXT NOT NULL,
  first_evaluated_at INTEGER NOT NULL,
  last_matched_at    INTEGER,
  version            INTEGER NOT NULL CHECK (version >= 1),
  PRIMARY KEY (owner_id, scope_key, criterion_id)
);`;

/** Migration 13, of the criteria section (ADR-0010, ADR-0025: one file per migration; `index.ts` is generated from this folder). */
export const migration: Migration = { version: 13, section: 'criteria', up: CRITERIA_V13 };
