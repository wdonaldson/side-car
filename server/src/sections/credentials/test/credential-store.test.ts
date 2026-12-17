import { describe, expect, it } from 'vitest';
import { CREDENTIALS_V12, MIGRATIONS, createSqliteCredentialStore, openMemoryStorage } from '../../storage/index.js';
import { createMemoryCredentialStore } from '../adapters/memory-credential-store.js';
import { CREDENTIAL_KINDS, CREDENTIAL_PURPOSES, HOLDERS } from '../domain/kinds.js';
import { CREDENTIAL_TABLES } from '../domain/store.js';
import { credentialStoreSuite, ref, status } from './credential-store-suite.js';

// F12 T003: one behaviour suite over the in-memory store and the SQLite adapter, then the schema's own rules.

credentialStoreSuite('in memory', createMemoryCredentialStore);
credentialStoreSuite('SQLite', () => createSqliteCredentialStore(openMemoryStorage()));

const tableNames = (): string[] => (openMemoryStorage().prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);

describe('the tables the SQLite adapter implements', () => {
  it('are migration 12, owned by credentials, and are the tables CREDENTIAL_TABLES lists', () => {
    expect(MIGRATIONS.find((m) => m.version === 12)).toMatchObject({ section: 'credentials', up: CREDENTIALS_V12 });
    expect(CREDENTIALS_V12.match(/CREATE TABLE (\w+)/g)?.map((m) => m.replace('CREATE TABLE ', ''))).toEqual([...CREDENTIAL_TABLES]);
    for (const t of CREDENTIAL_TABLES) expect(tableNames()).toContain(t);
  });

  it('constrain the kind, purpose and holder to the words the section uses (no `env` kind, no `engine` purpose)', () => {
    const list = (column: string): string[] => {
      const m = new RegExp(`${column}\\s+TEXT NOT NULL CHECK \\(${column} IN \\(([^)]*)\\)`).exec(CREDENTIALS_V12);
      return (m?.[1] ?? '').split(',').map((s) => s.trim().replace(/'/g, ''));
    };
    expect(list('kind')).toEqual([...CREDENTIAL_KINDS]);
    expect(list('purpose')).toEqual([...CREDENTIAL_PURPOSES]);
    expect(list('holder')).toEqual([...HOLDERS]);
  });

  it('refuse, in the table itself, a kind, purpose, holder or result they do not know', () => {
    const db = openMemoryStorage();
    const insert = (kind: string, purpose: string, holder: string) =>
      db.prepare('INSERT INTO credential_ref (id, owner_id, name, scope_ref, purpose, kind, locator, holder, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1)').run(`${kind}${purpose}${holder}`, 'me', 'n', `s${kind}${purpose}${holder}`, purpose, kind, 'x', holder);
    expect(() => insert('env', 'api', 'personal')).toThrow();
    expect(() => insert('file', 'engine', 'personal')).toThrow();
    expect(() => insert('file', 'api', 'robot')).toThrow();
    expect(() => insert('file', 'api', 'personal')).not.toThrow();
    const badStatus = (column: string, value: string) => db.prepare(`INSERT INTO credential_status (credential_ref_id, ${column}) VALUES ('fileapipersonal', ?)`).run(value);
    expect(() => badStatus('last_result', 'maybe')).toThrow();
    expect(() => badStatus('perms_warning', 'readable')).toThrow();
    expect(() => badStatus('git_result', 'unknown')).toThrow();
    expect(() => badStatus('last_result', 'sso-required')).not.toThrow();
  });

  it('refuse a locator over 1,024 characters, and a second reference for the same owner, scope and purpose', () => {
    const db = openMemoryStorage();
    const add = (id: string, locator: string) =>
      db.prepare("INSERT INTO credential_ref (id, owner_id, name, scope_ref, purpose, kind, locator, holder, created_at, updated_at) VALUES (?, 'me', 'n', 'gh:github.com', 'api', 'file', ?, 'personal', 1, 1)").run(id, locator);
    expect(() => add('a', 'x'.repeat(1025))).toThrow();
    expect(() => add('b', 'x'.repeat(1024))).not.toThrow();
    expect(() => add('c', 'y')).toThrow(/UNIQUE/);
  });

  it('take a status away with its reference, and nothing else', async () => {
    const db = openMemoryStorage();
    const store = createSqliteCredentialStore(db);
    await store.put(ref({ id: 'r1' }));
    await store.putStatus(status({ credentialRefId: 'r1' }));
    db.prepare("DELETE FROM credential_ref WHERE id = 'r1'").run();
    expect(db.prepare('SELECT COUNT(*) AS n FROM credential_status').get()).toEqual({ n: 0 });
  });

  it('hold the same scopes the contract kit calls names: a list as JSON text, nothing queried through it', async () => {
    const db = openMemoryStorage();
    const store = createSqliteCredentialStore(db);
    await store.put(ref({ id: 'r1' }));
    await store.putStatus(status({ credentialRefId: 'r1', scopes: ['repo', 'read:org'] }));
    expect(db.prepare('SELECT scopes FROM credential_status').get()).toEqual({ scopes: '["repo","read:org"]' });
  });
});
