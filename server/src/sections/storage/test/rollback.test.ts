import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Migration } from '@prdash/contracts';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { NewerDatabaseError, listBackups, openStorage, readDatabaseVersions, rollbackToBackup, RollbackError } from '../adapters/migration-runner.js';
import { MIGRATIONS as ALL_MIGRATIONS } from '../migrations/index.js';

// ADR-0020: an upgrade can be undone with the backup that was taken before its migrations (AC-F00-6.1), and the
// database can say which schema and which app version it holds, read-only, so the launcher can refuse early.

const MIGRATIONS = ALL_MIGRATIONS.slice(0, 1);
const NOTES: Migration = { version: 2, section: 'fixture', up: `CREATE TABLE note (id INTEGER PRIMARY KEY, body TEXT NOT NULL); INSERT INTO note (body) VALUES ('one');` };
const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'prdash-rollback-'));
  dirs.push(d);
  return d;
};
let clock = Date.parse('2026-03-02T10:00:00Z');
const now = (): number => clock;
const dbFile = (dir: string): string => join(dir, 'review-queue.db');

async function open(dir: string, migrations: readonly Migration[], appVersion: string): Promise<void> {
  const { db } = await openStorage({ dataDir: dir, migrations, appVersion, now });
  db.close();
}
const tables = (path: string): string[] => {
  const db = new Database(path, { readonly: true });
  try {
    return (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`).all() as { name: string }[]).map((r) => r.name);
  } finally {
    db.close();
  }
};

describe('reading the versions a database holds', () => {
  it('is undefined for no file, and says the schema and the app version that last opened it', async () => {
    const dir = tmp();
    expect(readDatabaseVersions(dbFile(dir))).toBeUndefined();
    await open(dir, MIGRATIONS, '0.1.0');
    expect(readDatabaseVersions(dbFile(dir))).toEqual({ schema: 1, appVersion: '0.1.0' });
  });

  it('does not create or change anything', async () => {
    const dir = tmp();
    await open(dir, MIGRATIONS, '0.1.0');
    const before = readdirSync(dir).sort();
    readDatabaseVersions(dbFile(dir));
    expect(readdirSync(dir).sort()).toEqual(before);
  });

  it('a newer database names the app version that wrote it in the refusal', async () => {
    const dir = tmp();
    await open(dir, [...MIGRATIONS, NOTES], '0.3.0');
    const e = await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.2.0', now }).then(() => null, (x: unknown) => x);
    expect(e).toBeInstanceOf(NewerDatabaseError);
    expect((e as Error).message).toContain('0.3.0');
    expect((e as NewerDatabaseError).writtenBy).toBe('0.3.0');
  });
});

describe('listing and rolling back to the backup taken before a migration', () => {
  async function upgraded(): Promise<string> {
    const dir = tmp();
    await open(dir, MIGRATIONS, '0.1.0');
    clock += 60_000;
    await open(dir, [...MIGRATIONS, NOTES], '0.2.0');
    return dir;
  }

  it('lists the backups newest first, with the schema and app version each holds', async () => {
    const dir = await upgraded();
    const list = listBackups(dir);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ schema: 1, appVersion: '0.1.0' });
    expect(list[0]?.name).toMatch(/^prdash-1-2-\d{8}T\d{6}Z\.db$/);
  });

  it('puts the backup back, keeps the upgraded database aside, and leaves a database the previous version opens', async () => {
    const dir = await upgraded();
    expect(tables(dbFile(dir))).toContain('note');
    clock += 60_000;
    const r = rollbackToBackup({ dataDir: dir, now });
    expect(r).toMatchObject({ schema: 1, appVersion: '0.1.0' });
    expect(tables(dbFile(dir))).not.toContain('note');
    expect(tables(r.keptAs)).toContain('note');
    expect(r.keptAs).toContain(join(dir, 'backups'));
    // The previous version opens it without migrating anything.
    const { db, from, to } = await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.1.0', now });
    expect([from, to]).toEqual([1, 1]);
    db.close();
    // The backup itself is kept, so a second rollback is possible.
    expect(listBackups(dir)).toHaveLength(1);
  });

  it('refuses a backup that does not verify, and changes nothing', async () => {
    const dir = await upgraded();
    const [only] = listBackups(dir);
    writeFileSync(only?.path as string, 'this is not a database');
    expect(() => rollbackToBackup({ dataDir: dir, now })).toThrow(RollbackError);
    expect(tables(dbFile(dir))).toContain('note');
  });

  it('says plainly when there is no backup', async () => {
    const dir = tmp();
    await open(dir, MIGRATIONS, '0.1.0');
    expect(() => rollbackToBackup({ dataDir: dir, now })).toThrow(/no backup/i);
    expect(existsSync(dbFile(dir))).toBe(true);
  });

  it('takes a named backup, and refuses one outside the backups folder', async () => {
    const dir = await upgraded();
    const [only] = listBackups(dir);
    expect(rollbackToBackup({ dataDir: dir, now, backup: only?.name as string }).schema).toBe(1);
    const outside = join(dir, 'elsewhere.db');
    mkdirSync(join(dir, 'x'), { recursive: true });
    expect(() => rollbackToBackup({ dataDir: dir, now, backup: outside })).toThrow(/backups folder/i);
  });

  it('refuses while a migration marker says one was interrupted: start restores that itself', async () => {
    const dir = await upgraded();
    writeFileSync(join(dir, 'run', 'migrating.json'), '{}');
    expect(() => rollbackToBackup({ dataDir: dir, now })).toThrow(/interrupted/i);
  });
});
