// The tables the criteria section owns (F17 T009, data-model.md): the history of every saved criterion and what the editor needs
// to say "matches nothing for 30 days". The port types are in @prdash/contracts (criteria-history-store.ts) so the SQLite adapter
// in `storage` can implement them; this section ships the table text and the in-memory adapter. A test keeps the text equal to
// migration 13. No column holds a credential, a locator or PR text: `value` is a criterion, which is rules, never PR content.

export const CRITERIA_TABLES = ['criterion_version', 'criterion_seen'] as const;

/**
 * `criterion_version` is append-only: the triggers refuse an UPDATE or a DELETE, so a restore is always a new row and a deleted
 * criterion keeps its history (AC-F17-3.2). The version is unique per (owner, scope, criterion). History is the user's own and
 * is kept when a source is removed, so nothing here references `source`.
 */
export const CRITERIA_SCHEMA = `CREATE TABLE criterion_version (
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
