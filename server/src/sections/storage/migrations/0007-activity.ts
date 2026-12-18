import type { Migration } from '@prdash/contracts';

/**
 * `closed_pr` (activity, F02 US7): the final state of a PR the user took part in, fetched once when it closed. The text is
 * the activity section's CLOSED_PR_SCHEMA, copied here because storage (tier 1) cannot import another section; a test in
 * the activity section keeps the two equal.
 */
export const ACTIVITY_V7 = `CREATE TABLE closed_pr (
  owner_id TEXT NOT NULL,
  pr_key TEXT NOT NULL,
  platform TEXT NOT NULL,       -- github, ado
  repo TEXT NOT NULL,           -- org/repo, or project/repo
  number INTEGER NOT NULL,
  title TEXT NOT NULL,
  author TEXT NOT NULL,
  final_state TEXT NOT NULL,    -- merged, closed, completed, abandoned
  closed_at INTEGER NOT NULL,
  url TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,  -- the one final-state fetch
  snapshot TEXT NOT NULL,       -- JSON: comments, votes, ai, findings
  PRIMARY KEY (owner_id, pr_key)
);
CREATE INDEX closed_pr_by_closed ON closed_pr(owner_id, closed_at);`;

/** Migration 7, of the activity section (ADR-0010, ADR-0025: one file per migration; `index.ts` is generated from this folder). */
export const migration: Migration = { version: 7, section: 'activity', up: ACTIVITY_V7 };
