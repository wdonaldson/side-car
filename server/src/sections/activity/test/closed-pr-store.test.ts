import { describe, expect, it } from 'vitest';
import { ACTIVITY_V7, createSqliteClosedPrStore, MIGRATIONS, openMemoryStorage } from '../../storage/index.js';
import { createMemoryClosedPrStore } from '../history/adapters/memory-closed-pr-store.js';
import { CLOSED_PR_COLUMNS, CLOSED_PR_SCHEMA } from '../history/domain/closed-pr.js';
import { closedPrStoreSuite } from './closed-pr-suite.js';

// One behaviour suite, over the in-memory store and the SQLite adapter (F02 T024, AC-F02-7.3).
closedPrStoreSuite('in memory', createMemoryClosedPrStore);
closedPrStoreSuite('SQLite', () => createSqliteClosedPrStore(openMemoryStorage()));

describe('the table the SQLite adapter implements', () => {
  it('is the activity section’s own CLOSED_PR_SCHEMA, as migration 7', () => {
    expect(ACTIVITY_V7).toBe(CLOSED_PR_SCHEMA);
    expect(MIGRATIONS.find((m) => m.version === 7)).toMatchObject({ section: 'activity', up: CLOSED_PR_SCHEMA });
  });

  it('has the columns of CLOSED_PR_COLUMNS, in order, and the by-close-date index', () => {
    const db = openMemoryStorage();
    expect((db.prepare('PRAGMA table_info(closed_pr)').all() as { name: string }[]).map((c) => c.name)).toEqual([...CLOSED_PR_COLUMNS]);
    expect((db.prepare('PRAGMA index_list(closed_pr)').all() as { name: string }[]).map((i) => i.name)).toContain('closed_pr_by_closed');
  });
});
