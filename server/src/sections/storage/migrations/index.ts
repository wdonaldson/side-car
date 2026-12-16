import type { Migration } from '@prdash/contracts';

/**
 * Schema migrations, forward-only and numbered across the whole app (ADR-0010). Each is tagged with the section that
 * owns its tables; a section adds its migrations here, in version order. Portable SQL only.
 */
export const STORAGE_V1 = `
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE migration_history (
  version     INTEGER PRIMARY KEY,
  section     TEXT NOT NULL,
  applied_at  INTEGER NOT NULL,
  app_version TEXT NOT NULL,
  backup_path TEXT
);
CREATE TABLE job (
  id               TEXT PRIMARY KEY,
  kind             TEXT NOT NULL,
  payload_version  INTEGER NOT NULL,
  payload          TEXT NOT NULL,
  dedupe_key       TEXT,
  principal_id     TEXT NOT NULL,
  state            TEXT NOT NULL,
  reason           TEXT,
  not_before       INTEGER NOT NULL,
  priority         INTEGER NOT NULL,
  attempt          INTEGER NOT NULL DEFAULT 0,
  interruptions    INTEGER NOT NULL DEFAULT 0,
  max_attempts     INTEGER NOT NULL,
  lease_owner      TEXT,
  lease_expires_at INTEGER,
  child_pid        INTEGER,
  child_started_at INTEGER,
  correlation      TEXT NOT NULL,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL
);
CREATE UNIQUE INDEX job_dedupe_open ON job(dedupe_key)
  WHERE state NOT IN ('succeeded','failed','cancelled','superseded','skipped');
CREATE INDEX job_ready ON job(state, not_before, priority, created_at);
CREATE TABLE worker_heartbeat (
  instance_id TEXT PRIMARY KEY,
  pid         INTEGER,
  started_at  INTEGER,
  beat_at     INTEGER NOT NULL,
  app_version TEXT NOT NULL,
  draining    INTEGER NOT NULL DEFAULT 0
);
`;

export const MIGRATIONS: readonly Migration[] = [{ version: 1, section: 'storage', up: STORAGE_V1 }];
