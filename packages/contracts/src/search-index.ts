// The persistence port for queue search (F02 US4, AC-F02-4.1): a derived full-text index over the cached open PRs, so a
// search finds a PR by its title, repo, number, author, work item or the text of its comments, across all open PRs and not
// one view. Types only. It lives here, not in `ranking`, so the SQLite adapter in `storage` (tier 1) can implement it
// without importing another section (ADR-0010, ADR-0017). The index is derived: it can always be rebuilt from the cache.

import type { PrKey } from './storage.js';

export const SEARCH_INDEX_CONTRACT_VERSION = '1.0.0';

export interface SearchIndex {
  /**
   * The open PRs whose indexed text has every word of `text` (case-insensitive, a word matches the start of a word). The
   * text is plain words from a person, never search syntax: quotes, operators and punctuation in it are just text. Best
   * match first, at most `limit` (default 200). Blank text matches nothing; the caller does not filter then.
   */
  search(text: string, limit?: number): Promise<PrKey[]>;
  /** Re-reads these PRs from the cache: a PR that is open is indexed again, one that is gone or no longer open is dropped. */
  refresh(prKeys: readonly PrKey[]): Promise<void>;
  /** Drops the index and builds it again from the cache; returns how many PRs it holds. Safe at any time. */
  rebuild(): Promise<number>;
}
