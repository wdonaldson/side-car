import { describe, expect, it } from 'vitest';
import { FOCUS_V14, MIGRATIONS, createSqliteFocusStateStore, openMemoryStorage } from '../../storage/index.js';
import { createMemoryFocusStateStore } from '../adapters/memory-focus-state-store.js';
import { FOCUS_SCHEMA, FOCUS_TABLES } from '../domain/schema.js';
import { focusStateStoreSuite, snooze } from './focus-state-store-suite.js';

// One behaviour suite, over the in-memory store and the SQLite adapter (F03 T003).
focusStateStoreSuite('in memory', createMemoryFocusStateStore);
focusStateStoreSuite('SQLite', () => createSqliteFocusStateStore(openMemoryStorage()));

describe('the tables the SQLite adapter implements', () => {
  it('are migration 14, owned by focus, and the focus section’s FOCUS_SCHEMA says so', () => {
    expect(MIGRATIONS.find((m) => m.version === 14)).toMatchObject({ section: 'focus', up: FOCUS_V14 });
    expect(FOCUS_V14).toBe(FOCUS_SCHEMA);
  });

  it('are the tables FOCUS_TABLES lists, and no other', () => {
    const names = (openMemoryStorage().prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('snooze','hide','follow_up','away_state','away_route')").all() as { name: string }[]).map((t) => t.name).sort();
    expect(names).toEqual([...FOCUS_TABLES].sort());
    expect(FOCUS_SCHEMA.match(/CREATE TABLE (\w+)/g)?.map((m) => m.replace('CREATE TABLE ', ''))).toEqual([...FOCUS_TABLES]);
  });

  it('hold no column for a credential, a locator or PR text', () => {
    const db = openMemoryStorage();
    const cols = FOCUS_TABLES.flatMap((t) => (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name));
    expect(cols.filter((c) => /token|secret|password|credential|url|path|title|body|branch/i.test(c))).toEqual([]);
  });

  it('refuse, in the table itself, an unknown snooze choice, a woke time with no reason, a note over 200 characters and an away over 30 days', () => {
    const db = openMemoryStorage();
    const insertSnooze = (over: Record<string, unknown>): unknown =>
      db.prepare('INSERT INTO snooze (id, owner_id, pr_key, until_kind, wake_at, since_seq, created_at, woke_at, woke_reason) VALUES (@id, @o, @k, @kind, @wake, 0, 1, @at, @why)')
        .run({ id: `S${Math.random()}`, o: 'me', k: 'github:contoso/a#1', kind: 'author-push', wake: null, at: null, why: null, ...over });
    expect(() => insertSnooze({ kind: 'whenever' })).toThrow(/CHECK/);
    expect(() => insertSnooze({ at: 5 })).toThrow(/CHECK/);
    expect(() => insertSnooze({ kind: 'for-hours' })).toThrow(/CHECK/);
    expect(() => db.prepare("INSERT INTO follow_up (id, owner_id, note, origin, created_at) VALUES ('F', 'me', ?, 'remind-me', 1)").run('x'.repeat(201))).toThrow(/CHECK/);
    expect(() => db.prepare("INSERT INTO away_state (id, owner_id, started_at, until_at, backup_person_id) VALUES ('A', 'me', 0, 2592000001, 'p')").run()).toThrow(/CHECK/);
  });

  it('refuse a second active row for the same PR or owner, which is what stops two windows racing', async () => {
    const db = openMemoryStorage();
    const ins = db.prepare("INSERT INTO snooze (id, owner_id, pr_key, until_kind, since_seq, created_at) VALUES (?, 'me', 'k', 'author-push', 0, 1)");
    ins.run('A');
    expect(() => ins.run('B')).toThrow(/UNIQUE/);
    await createSqliteFocusStateStore(db).wake('me', 'k', 2, 'event');
    expect(() => ins.run('C')).not.toThrow();
  });

  it('keep an ended snooze, so Undo and History can still read it', async () => {
    const db = openMemoryStorage();
    const store = createSqliteFocusStateStore(db);
    await store.snooze(snooze());
    await store.unsnooze('me', 'github:contoso/payments#101', 2);
    expect((db.prepare('SELECT COUNT(*) AS n FROM snooze').get() as { n: number }).n).toBe(1);
  });
});
