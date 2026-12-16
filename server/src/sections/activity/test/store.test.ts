import { describe, expect, it } from 'vitest';
import { createSqliteActivityStore, MIGRATIONS, openMemoryStorage } from '../../storage/index.js';
import { createMemoryActivityStore } from '../adapters/memory-store.js';
import { ACTIVITY_COLUMNS, ACTIVITY_SCHEMA } from '../domain/store.js';
import { activityStoreSuite } from './store-suite.js';

// One behaviour suite, over the in-memory store and the SQLite adapter (AC-F13-4.1: what happened is kept, in order).
activityStoreSuite('in memory', createMemoryActivityStore);
activityStoreSuite('SQLite', () => createSqliteActivityStore(openMemoryStorage()));

describe('the table the SQLite adapter implements', () => {
  it('is the activity section’s own ACTIVITY_SCHEMA, as migration 3', () => {
    const m = MIGRATIONS.find((x) => x.version === 3);
    expect(m).toMatchObject({ section: 'activity', up: ACTIVITY_SCHEMA });
  });

  it('has the columns of ACTIVITY_COLUMNS, in order', () => {
    const db = openMemoryStorage();
    const cols = (db.prepare('PRAGMA table_info(activity_entry)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).toEqual([...ACTIVITY_COLUMNS]);
  });
});
