import type { PrKey, SearchIndex } from '@prdash/contracts';
import type Database from 'better-sqlite3';
import { promisified, type Sync } from './as-promise.js';

const DEFAULT_LIMIT = 200;

/**
 * Turns what a person typed into an FTS5 query that means "every word, each at the start of a word", and never syntax:
 * each word becomes a quoted string with its quotes doubled, so `AND`, `NEAR`, `-`, `*`, `:` and quotes are only text.
 * A word with no letter or digit in it (a lone `-` or `"`) would tokenise to nothing, so it is dropped. Blank in, blank out.
 */
export function toMatchQuery(text: string): string {
  return text
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w))
    .map((w) => `"${w.replace(/"/g, '""')}"*`)
    .join(' ');
}

/** The text of one open PR, as the index holds it. */
const DOC_SQL = `
  SELECT p.pr_key AS pr_key, p.title AS title, p.repo AS repo, CAST(p.number AS TEXT) AS number,
         TRIM(COALESCE(p.author_name, '') || ' ' || p.author_login) AS author,
         COALESCE((SELECT group_concat(w.ref || ' ' || w.title, ' ') FROM work_item_link w WHERE w.pr_key = p.pr_key), '') AS work_item,
         COALESCE((SELECT group_concat(c.body, ' ') FROM comment c WHERE c.pr_key = p.pr_key), '') AS comments
  FROM pull_request p WHERE p.state = 'open'`;

/**
 * The queue search index over the `search_doc` FTS5 table, built from the PR cache (`pull_request`, `comment`,
 * `work_item_link`). It is derived: `rebuild` drops the rows and reads the cache again.
 */
export function createSqliteSearchIndex(db: Database.Database): SearchIndex {
  return promisified<SearchIndex>(createSqliteSearchIndexTx(db));
}

export function createSqliteSearchIndexTx(db: Database.Database): Sync<SearchIndex> {
  const put = db.prepare('INSERT INTO search_doc (pr_key, title, repo, number, author, work_item, comments) VALUES (@pr_key, @title, @repo, @number, @author, @work_item, @comments)');
  const drop = db.prepare('DELETE FROM search_doc WHERE pr_key = ?');
  const one = db.prepare(`${DOC_SQL} AND p.pr_key = ?`);
  const all = db.prepare(DOC_SQL);
  const find = db.prepare('SELECT pr_key FROM search_doc WHERE search_doc MATCH ? ORDER BY rank LIMIT ?');
  const count = db.prepare('SELECT count(*) AS n FROM search_doc');

  const refreshAll = db.transaction((keys: readonly PrKey[]) => {
    for (const key of keys) {
      drop.run(key);
      const doc = one.get(key);
      if (doc !== undefined) put.run(doc);
    }
  });
  const rebuildAll = db.transaction(() => {
    db.exec('DELETE FROM search_doc');
    for (const doc of all.all()) put.run(doc);
    return (count.get() as { n: number }).n;
  });

  return {
    search(text, limit = DEFAULT_LIMIT) {
      const q = toMatchQuery(text);
      if (q === '') return [];
      return (find.all(q, Math.max(0, Math.floor(limit))) as { pr_key: string }[]).map((r) => r.pr_key as PrKey);
    },
    refresh: (keys) => void refreshAll(keys),
    rebuild: () => rebuildAll(),
  };
}
