import { describe, expect, it } from 'vitest';
import { createSqliteMeta, openMemoryStorage } from '../index.js';

// `meta` is the small key-value table every database has (the schema version, the principal). Sections that keep one
// small value (the cost breaker's state) use it through this wrapper rather than a table of their own.

describe('the meta key-value store', () => {
  it('stores text under a key, replaces it, and reads nothing for a key it does not have', () => {
    const meta = createSqliteMeta(openMemoryStorage());
    expect(meta.get('agent-runner.breaker')).toBeUndefined();
    meta.set('agent-runner.breaker', '{"a":1}');
    meta.set('agent-runner.breaker', '{"a":2}');
    expect(meta.get('agent-runner.breaker')).toBe('{"a":2}');
  });

  it('shares the table with the storage keys, and leaves them alone', () => {
    const db = openMemoryStorage();
    db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', '4')").run();
    createSqliteMeta(db).set('x.y', 'z');
    expect(createSqliteMeta(db).get('schema_version')).toBe('4');
  });

  it('joins the surrounding transaction, so a rollback takes the write with it', () => {
    const db = openMemoryStorage();
    const meta = createSqliteMeta(db);
    expect(() => db.transaction(() => { meta.set('k', 'v'); throw new Error('rolled back'); }).immediate()).toThrow('rolled back');
    expect(meta.get('k')).toBeUndefined();
  });
});
