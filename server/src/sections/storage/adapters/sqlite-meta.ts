import type Database from 'better-sqlite3';

/**
 * The `meta` table as a synchronous key-value store, for a section's one small value (the cost breaker's state). The
 * keys are namespaced by section (`agent-runner.breaker`); storage's own (`schema_version`, `principal_id`) are not for
 * writing here. Synchronous so a write inside the job queue's transaction on the same connection is part of it.
 */
export function createSqliteMeta(db: Database.Database): { get(key: string): string | undefined; set(key: string, value: string): void } {
  const read = db.prepare('SELECT value FROM meta WHERE key = ?');
  const write = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  return {
    get: (key) => (read.get(key) as { value: string } | undefined)?.value,
    set: (key, value) => void write.run(key, value),
  };
}
