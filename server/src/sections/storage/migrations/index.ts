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

/**
 * `cost_ledger` (agent-runner, ADR-0015; data-model.md): append-only. The data-model columns, plus `pr_key`, `trigger`,
 * `note` and `resets_at` from the ledger domain (PO decision on #179). `scope_path` is the run's scope keys joined with
 * ' > ' (global first), so a prefix query answers spend per source, project or repo. `cost_basis` and `engine_id` are
 * nullable until the runner passes them at settlement.
 */
export const AGENT_RUNNER_V2 = `
CREATE TABLE cost_ledger (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, run_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('reserve','settle','release','adjust')),
  micros INTEGER NOT NULL,
  tokens_in INTEGER, tokens_out INTEGER, tokens_cache_r INTEGER, tokens_cache_w INTEGER, wall_ms INTEGER,
  cost_basis TEXT, billing_src TEXT NOT NULL,
  engine_id TEXT, model TEXT, rule_ids TEXT,
  scope_path TEXT NOT NULL, local_day TEXT NOT NULL, created_at INTEGER NOT NULL,
  pr_key TEXT NOT NULL,
  "trigger" TEXT NOT NULL CHECK ("trigger" IN ('unattended','manual')),
  note TEXT CHECK (note IS NULL OR note IN ('lost','plan-limit')),
  resets_at INTEGER
);
CREATE INDEX cost_ledger_day_scope ON cost_ledger(local_day, scope_path);
CREATE INDEX cost_ledger_run ON cost_ledger(run_id);
`;

export const MIGRATIONS: readonly Migration[] = [
  { version: 1, section: 'storage', up: STORAGE_V1 },
  { version: 2, section: 'agent-runner', up: AGENT_RUNNER_V2 },
];
