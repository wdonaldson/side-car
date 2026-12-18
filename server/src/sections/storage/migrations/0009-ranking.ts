import type { Migration } from '@prdash/contracts';

/**
 * `search_doc` (ranking, F02 US4): the derived full-text index behind queue search. A PR's text is indexed as text, never
 * executed. `pr_key` is stored, not indexed, and names the cached PR (a rowid is not stable across a VACUUM). Rebuildable
 * from the cache at any time, so it is never a source of truth.
 */
export const RANKING_V9 = `CREATE VIRTUAL TABLE search_doc USING fts5(
  pr_key UNINDEXED,
  title,
  repo,
  number,
  author,
  work_item,
  comments,
  tokenize = 'unicode61 remove_diacritics 2',
  prefix = '2 3'
);`;

/** Migration 9, of the ranking section (ADR-0010, ADR-0025: one file per migration; `index.ts` is generated from this folder). */
export const migration: Migration = { version: 9, section: 'ranking', up: RANKING_V9 };
