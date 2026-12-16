// The Activity store port and the table behind it. See ADR-0017 and data-model.md (`activity_entry`).
// The port types live in @prdash/contracts (activity-store.ts), so the SQLite adapter in `storage` can implement them;
// this section ships the table definition and the in-memory adapter (adapters/memory-store.ts). Nothing here imports a database.

export type { ActivityCutoffs, ActivityFilter, ActivityRow, ActivityStore } from '@prdash/contracts';

/** Column names of `activity_entry`, one per ActivityRow field in the same order (a test keeps them in step). */
export const ACTIVITY_COLUMNS = [
  'id', 'owner_id', 'kind', 'at', 'subject', 'summary', 'why', 'action_id', 'run_id', 'cost_micros', 'duration_ms', 'correlation', 'data',
] as const;

/**
 * The table for the storage section's migration (portable SQL, ADR-0010). Owned by `activity`, numbered by the runner.
 * `data` is kind-specific JSON typed by `ActivityData` in @prdash/contracts.
 */
export const ACTIVITY_SCHEMA = `CREATE TABLE activity_entry (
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
