// The Activity store port, and the table it persists to. See ADR-0017 and data-model.md (`activity_entry`).
// Storage (agent A) writes the SQLite adapter and the migration against ACTIVITY_SCHEMA; this section ships only the
// in-memory adapter (adapters/memory-store.ts). Nothing here imports a database.

import type { ActivityKind } from '@prdash/contracts';

/**
 * One row of `activity_entry`, in camelCase. The SQLite adapter maps each field to the column in ACTIVITY_COLUMNS.
 * `correlation` and `data` are JSON text, already redacted by the service: an adapter stores them as given.
 */
export interface ActivityRow {
  id: string;
  ownerId: string;
  kind: ActivityKind;
  at: number;
  subject: string | null;
  summary: string;
  why: string | null;
  /** For posts: the click that authorized it. */
  actionId: string | null;
  runId: string | null;
  costMicros: number | null;
  durationMs: number | null;
  correlation: string;
  data: string;
}

export interface ActivityFilter {
  ownerId: string;
  kinds?: readonly ActivityKind[];
  /** A PR key, scope ref or source id, matched exactly. */
  subject?: string;
  /** Inclusive lower and exclusive upper bound, UTC ms. */
  from?: number;
  to?: number;
  limit: number;
}

/** Append-only: nothing edits an entry. Retention (F13, AC-F13-4.4) adds a prune method with its own slice. */
export interface ActivityStore {
  append(row: ActivityRow): Promise<void>;
  /** Newest first (`at` descending, then insertion order descending), at most `limit` rows, only this owner's. */
  query(filter: ActivityFilter): Promise<ActivityRow[]>;
}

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
