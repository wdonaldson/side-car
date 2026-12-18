import type { Migration } from '@prdash/contracts';

/**
 * `pr_interaction` (activity, F02 US7): what the user did on a PR, which decides whether a closed PR shows in History. The
 * text is the activity section's PR_INTERACTION_SCHEMA, copied here because storage (tier 1) cannot import another
 * section; a test in the activity section keeps the two equal.
 */
export const ACTIVITY_V8 = `CREATE TABLE pr_interaction (
  owner_id TEXT NOT NULL,
  pr_key TEXT NOT NULL,
  id TEXT NOT NULL,             -- a ULID
  kind TEXT NOT NULL,           -- viewed-file, commented, replied, approved, voted, requested-changes, merged, closed, abandoned, ai-review, snoozed, pinned, assigned
  at INTEGER NOT NULL,
  summary TEXT NOT NULL,
  PRIMARY KEY (owner_id, pr_key, id)
);
CREATE INDEX pr_interaction_by_pr ON pr_interaction(owner_id, pr_key, at);`;

/** Migration 8, of the activity section (ADR-0010, ADR-0025: one file per migration; `index.ts` is generated from this folder). */
export const migration: Migration = { version: 8, section: 'activity', up: ACTIVITY_V8 };
