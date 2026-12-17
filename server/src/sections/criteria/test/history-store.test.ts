import { describe, expect, it } from 'vitest';
import { CRITERIA_V13, MIGRATIONS, createSqliteCriteriaHistoryStore, openMemoryStorage } from '../../storage/index.js';
import { createMemoryCriteriaHistoryStore } from '../adapters/memory-history-store.js';
import { CRITERIA_SCHEMA, CRITERIA_TABLES } from '../domain/history-schema.js';
import { criteriaHistoryStoreSuite, row } from './history-store-suite.js';

// One behaviour suite, over the in-memory store and the SQLite adapter (F17 T009).
criteriaHistoryStoreSuite('in memory', createMemoryCriteriaHistoryStore);
criteriaHistoryStoreSuite('SQLite', () => createSqliteCriteriaHistoryStore(openMemoryStorage()));

describe('the tables the SQLite adapter implements', () => {
  it('are migration 13, owned by criteria, and the criteria section’s CRITERIA_SCHEMA says so', () => {
    expect(MIGRATIONS.find((m) => m.version === 13)).toMatchObject({ section: 'criteria', up: CRITERIA_V13 });
    expect(CRITERIA_V13).toBe(CRITERIA_SCHEMA);
  });

  it('are the tables CRITERIA_TABLES lists, and no other', () => {
    const names = (openMemoryStorage().prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'criterion%'").all() as { name: string }[]).map((t) => t.name).sort();
    expect(names).toEqual([...CRITERIA_TABLES].sort());
    expect(CRITERIA_SCHEMA.match(/CREATE TABLE (\w+)/g)?.map((m) => m.replace('CREATE TABLE ', ''))).toEqual([...CRITERIA_TABLES]);
  });

  it('hold no column for a credential, a locator or PR text', () => {
    const db = openMemoryStorage();
    const cols = CRITERIA_TABLES.flatMap((t) => (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name));
    expect(cols.filter((c) => /token|secret|password|credential|url|path|title|body|branch/i.test(c))).toEqual([]);
  });

  it('refuse a change to history: no UPDATE, no DELETE, whoever asks', async () => {
    const db = openMemoryStorage();
    await createSqliteCriteriaHistoryStore(db).append(row(), 0);
    expect(() => db.prepare("UPDATE criterion_version SET value = 'x'").run()).toThrow(/append-only/);
    expect(() => db.prepare('DELETE FROM criterion_version').run()).toThrow(/append-only/);
    expect((db.prepare('SELECT COUNT(*) AS n FROM criterion_version').get() as { n: number }).n).toBe(1);
  });

  it('refuse a version below 1, an unknown action, and a restore with no source (or a source on anything else)', () => {
    const db = openMemoryStorage();
    const insert = (over: Record<string, unknown>): void => {
      const r = { id: `X${Math.random()}`, owner_id: 'me', scope_key: 'global', criterion_id: 'view.a', version: 1, value: '{}', action: 'save', restored_from: null, saved_at: 1, saved_by: 'me', ...over };
      db.prepare('INSERT INTO criterion_version VALUES (@id, @owner_id, @scope_key, @criterion_id, @version, @value, @action, @restored_from, @saved_at, @saved_by)').run(r);
    };
    expect(() => insert({ version: 0 })).toThrow(/CHECK/);
    expect(() => insert({ action: 'rewrite' })).toThrow(/CHECK/);
    expect(() => insert({ action: 'restore' })).toThrow(/CHECK/);
    expect(() => insert({ action: 'save', restored_from: 1 })).toThrow(/CHECK/);
    expect(() => insert({ action: 'restore', restored_from: 1 })).not.toThrow();
  });

  it('refuse a second row for the same version, which is what stops two writers racing', () => {
    const db = openMemoryStorage();
    const ins = db.prepare("INSERT INTO criterion_version VALUES (?, 'me', 'global', 'view.a', 1, '{}', 'save', NULL, 1, 'me')");
    ins.run('A');
    expect(() => ins.run('B')).toThrow(/UNIQUE/);
  });

  it('survive a source being removed: history is the user’s own', () => {
    const db = openMemoryStorage();
    expect(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'criterion_version'").get()).not.toMatchObject({ sql: expect.stringMatching(/REFERENCES/) });
  });
});
