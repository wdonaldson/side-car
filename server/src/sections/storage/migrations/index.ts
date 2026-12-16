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

/**
 * `activity_entry` (activity, ADR-0017): the Activity log. The text is the activity section's ACTIVITY_SCHEMA, copied here
 * because storage (tier 1) cannot import another section; a test in the activity section keeps the two equal.
 */
export const ACTIVITY_V3 = `CREATE TABLE activity_entry (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL,
  kind TEXT NOT NULL,           -- sync, agent-run, post, settings, criteria, credentials, notify, system
  at INTEGER NOT NULL,
  subject TEXT,                 -- pr_key, scope ref or source id
  summary TEXT NOT NULL,        -- rendered from data; never PR text beyond the stored title
  why TEXT,                     -- rule ids, criterion id@version, trigger event, or the click
  action_id TEXT,               -- for posts: the click that authorized it
  run_id TEXT, cost_micros INTEGER, duration_ms INTEGER,
  correlation TEXT NOT NULL,    -- JSON: reqId, cycleId, eventId, jobId, runId, actionId
  data TEXT NOT NULL            -- kind-specific JSON
);
CREATE INDEX activity_by_time ON activity_entry(owner_id, at);
CREATE INDEX activity_by_subject ON activity_entry(subject, at);`;

/** `setting_override` (settings, ADR-0006): the text is the settings section's SETTING_OVERRIDE_SCHEMA, kept equal by a test there. */
export const SETTINGS_V4 = `CREATE TABLE setting_override (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL,
  scope_ref TEXT NOT NULL,      -- natural key of the scope, e.g. gh:github.com/acme/api
  layer TEXT NOT NULL,          -- global, source, org, repo
  key TEXT NOT NULL,            -- <section>.<name>
  item_id TEXT NOT NULL DEFAULT '',  -- merge-by-id collections: the item; '' otherwise
  value TEXT NOT NULL,          -- JSON
  updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL,
  UNIQUE (owner_id, scope_ref, key, item_id)
);
CREATE INDEX setting_override_by_key ON setting_override(owner_id, key);`;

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

export const MIGRATIONS: readonly Migration[] = [
  { version: 1, section: 'storage', up: STORAGE_V1 },
  { version: 2, section: 'agent-runner', up: AGENT_RUNNER_V2 },
  { version: 3, section: 'activity', up: ACTIVITY_V3 },
  { version: 4, section: 'settings', up: SETTINGS_V4 },
  { version: 5, section: 'storage', up: STORAGE_V5 },
];
