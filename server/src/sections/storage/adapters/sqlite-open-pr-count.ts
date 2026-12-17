import type Database from 'better-sqlite3';

/**
 * How many open pull requests the cache holds under a scope: a source (`gh:github.contoso.test`), an organisation or a project
 * (`gh:github.contoso.test/contoso`), or a repository. A scope key is a path, so a longer key is under a shorter one when it starts
 * with it and a `/`. Read only: the cache is sync's, and this answers "what depends on this credential" for F12 (AC-F12-4.2).
 */
export function createSqliteOpenPrCount(db: Database.Database): (scopeRef: string) => Promise<number> {
  const count = db.prepare(
    `SELECT COUNT(*) AS n FROM pull_request
     WHERE state = 'open' AND (source_id = @scope OR scope_key = @scope OR substr(scope_key, 1, length(@scope) + 1) = @scope || '/')`,
  );
  return (scopeRef) => Promise.resolve((count.get({ scope: scopeRef }) as { n: number }).n);
}
