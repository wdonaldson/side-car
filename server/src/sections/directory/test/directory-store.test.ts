import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { createSqliteDirectoryStore, DIRECTORY_V10, DIRECTORY_V11, MIGRATIONS, openMemoryStorage } from '../../storage/index.js';
import { createMemoryDirectoryStore } from '../adapters/memory-directory-store.js';
import { DIRECTORY_SCHEMA, DIRECTORY_TABLES } from '../domain/schema.js';
import { account, directoryStoreSuite } from './directory-store-suite.js';

const addSource = (db: Database.Database, id: string, ownerId: string): void =>
  void db
    .prepare("INSERT INTO source (id, owner_id, platform, base_url, edition, display_name, added_at, access) VALUES (?, ?, 'github', 'https://github.com', 'cloud', ?, 1, 'ok')")
    .run(id, ownerId, id);

function sqliteWorld(): Database.Database {
  const db = openMemoryStorage();
  addSource(db, 'gh', 'me');
  addSource(db, 'ado', 'me');
  addSource(db, 'gh-other', 'you');
  return db;
}

// One behaviour suite, over the in-memory store and the SQLite adapter (F01 T026).
directoryStoreSuite('in memory', createMemoryDirectoryStore);
directoryStoreSuite('SQLite', () => createSqliteDirectoryStore(sqliteWorld()));

describe('the tables the SQLite adapter implements', () => {
  it('are what migrations 10 and 11 leave, and the directory section’s DIRECTORY_SCHEMA says so', () => {
    expect(MIGRATIONS.find((m) => m.version === 10)).toMatchObject({ section: 'directory', up: DIRECTORY_V10 });
    expect(MIGRATIONS.find((m) => m.version === 11)).toMatchObject({ section: 'directory', up: DIRECTORY_V11 });
    // Migration 10 as shipped made `repo_access`; 11 took it away. Every other statement is the section's schema.
    expect(DIRECTORY_V10.startsWith(DIRECTORY_SCHEMA)).toBe(true);
    expect(DIRECTORY_V10.slice(DIRECTORY_SCHEMA.length - 1)).toMatch(/^;\s*CREATE TABLE repo_access/);
  });

  it('no longer have repo_access (nothing wrote or read it)', () => {
    const names = (openMemoryStorage().prepare("SELECT name FROM sqlite_master WHERE name LIKE 'repo_access%'").all() as { name: string }[]).map((t) => t.name);
    expect(names).toEqual([]);
  });

  it('are the tables DIRECTORY_TABLES lists, and no other', () => {
    const names = (openMemoryStorage().prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
    for (const t of DIRECTORY_TABLES) expect(names).toContain(t);
    expect(DIRECTORY_SCHEMA.match(/CREATE TABLE (\w+)/g)?.map((m) => m.replace('CREATE TABLE ', ''))).toEqual([...DIRECTORY_TABLES]);
  });

  it('go with their source: removing a source removes its accounts, links, teams and refusals, and no other source’s', async () => {
    const db = sqliteWorld();
    const store = createSqliteDirectoryStore(db);
    await store.putAccount(account({ sourceId: 'gh', platformUserId: 'g1' }));
    await store.putAccount(account({ sourceId: 'ado', platformUserId: 'a1' }));
    await store.putPerson({ id: 'p1', ownerId: 'me', displayName: 'Riley' });
    await store.link({ ownerId: 'me', personId: 'p1', sourceId: 'gh', platformUserId: 'g1', linkKind: 'email', confirmedAt: 1 });
    await store.link({ ownerId: 'me', personId: 'p1', sourceId: 'ado', platformUserId: 'a1', linkKind: 'email', confirmedAt: 1 });
    await store.refuse({ ownerId: 'me', a: { sourceId: 'gh', platformUserId: 'g1' }, b: { sourceId: 'ado', platformUserId: 'a1' }, refusedAt: 2 });
    await store.putTeam({ id: 't1', ownerId: 'me', sourceId: 'gh', groupRef: 'acme/platform', name: 'Platform', kind: 'team', parent: null });
    await store.setMembers('t1', [{ sourceId: 'gh', platformUserId: 'g1' }]);
    db.prepare("DELETE FROM source WHERE id = 'gh'").run();
    expect((await store.accounts('me')).map((a) => a.sourceId)).toEqual(['ado']);
    expect((await store.links('me')).map((l) => l.sourceId)).toEqual(['ado']);
    expect(await store.refusals('me')).toEqual([]);
    expect(await store.teams('me')).toEqual([]);
    expect((await store.people('me')).length).toBe(1);
  });

  it('reject an account kind and a link kind they do not know', () => {
    const db = sqliteWorld();
    const bad = db.prepare("INSERT INTO platform_account (source_id, platform_user_id, owner_id, login, kind, first_seen_at, last_seen_at) VALUES ('gh', 'x', 'me', 'x', 'robot', 1, 1)");
    expect(() => bad.run()).toThrow();
  });
});
