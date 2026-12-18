import type { Migration } from '@prdash/contracts';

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

/** Migration 3, of the activity section (ADR-0010, ADR-0025: one file per migration; `index.ts` is generated from this folder). */
export const migration: Migration = { version: 3, section: 'activity', up: ACTIVITY_V3 };
