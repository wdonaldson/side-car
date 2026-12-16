// The closed-PR store port and the table behind it (F02 US7). The port types live in @prdash/contracts
// (history-store.ts) so the SQLite adapter in `storage` can implement them; this section ships the table definition
// and the in-memory adapter. Nothing here imports a database.

export type { ClosedPrRow, ClosedPrStore, FinalState, PrPlatform, PrSnapshot } from '@prdash/contracts';

/** Column names of `closed_pr`, one per ClosedPrRow field in the same order (a test keeps them in step). */
export const CLOSED_PR_COLUMNS = [
  'owner_id', 'pr_key', 'platform', 'repo', 'number', 'title', 'author', 'final_state', 'closed_at', 'url', 'fetched_at', 'snapshot',
] as const;

/**
 * The table for the storage section's migration (portable SQL, ADR-0010). Owned by `activity`, numbered by the runner.
 * A row is made when a PR the user interacted with closes: the final state is fetched once and kept, so History never
 * polls (AC-F02-7.3). `snapshot` is JSON typed by `PrSnapshot` in @prdash/contracts: the user's comments and votes and
 * the AI findings as they were. A PR reopened on the platform loses its row and returns to the queue.
 */
export const CLOSED_PR_SCHEMA = `CREATE TABLE closed_pr (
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
