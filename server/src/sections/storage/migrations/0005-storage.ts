import type { Migration } from '@prdash/contracts';

/**
 * `change_event` and `consumer_cursor` (storage, ADR-0011, F01 T005). `seq` is the local ingest order, assigned by the
 * adapter from a counter in `meta` (no autoincrement, ADR-0010), so it is never reused after a prune. `payload` is ids and
 * flags only (JSON text; the adapter enforces it). A duplicate `(source_id, event_key)` is ignored (`ON CONFLICT DO NOTHING`).
 */
export const STORAGE_V5 = `CREATE TABLE change_event (
  seq         INTEGER PRIMARY KEY,
  id          TEXT NOT NULL UNIQUE,
  source_id   TEXT NOT NULL,
  event_key   TEXT NOT NULL,
  kind        TEXT NOT NULL,
  pr_key      TEXT,
  platform_at INTEGER,
  ingested_at INTEGER NOT NULL,
  backfill    INTEGER NOT NULL CHECK (backfill IN (0, 1)),
  payload     TEXT NOT NULL,
  UNIQUE (source_id, event_key)
);
CREATE INDEX change_event_by_pr ON change_event(pr_key, seq);
CREATE INDEX change_event_by_ingest ON change_event(ingested_at);
CREATE TABLE consumer_cursor (
  name       TEXT PRIMARY KEY,
  seq        INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);`;

/** Migration 5, of the storage section (ADR-0010, ADR-0025: one file per migration; `index.ts` is generated from this folder). */
export const migration: Migration = { version: 5, section: 'storage', up: STORAGE_V5 };
