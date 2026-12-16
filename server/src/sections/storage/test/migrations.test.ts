import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Migration } from '@prdash/contracts';
import { createLoggerFactory, memoryDestination } from '@prdash/core';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { MigrationFailedError, NeedsMigrationError, NewerDatabaseError, openStorage, type StorageOptions } from '../adapters/migration-runner.js';
import { MIGRATIONS as ALL_MIGRATIONS } from '../migrations/index.js';

/** These tests add their own fixture migrations after the first (storage) one, so they start from version 1 alone. */
const MIGRATIONS = ALL_MIGRATIONS.slice(0, 1);

// ADR-0010: a failed migration is backed up, verified, restored and reported (AC-F13-1.2 and AC-F00-6.1, test first).

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'prdash-storage-'));
  dirs.push(d);
  return d;
};

const NOTES: Migration = { version: 2, section: 'fixture', up: `CREATE TABLE note (id INTEGER PRIMARY KEY, body TEXT NOT NULL); INSERT INTO note (body) VALUES ('one'), ('two');` };
const ADD_COLUMN: Migration = { version: 3, section: 'fixture', up: `ALTER TABLE note ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0; UPDATE note SET pinned = 1 WHERE id = 1;` };
// Changes rows, then fails: the table "nope" does not exist.
const BROKEN: Migration = { version: 3, section: 'fixture', up: `UPDATE note SET body = 'changed'; INSERT INTO note (body) VALUES ('three'); INSERT INTO nope VALUES (1);` };

const T = Date.parse('2026-03-02T10:00:00Z');
const STAMP = '20260302T100000Z';

function options(dataDir: string, migrations: readonly Migration[], over: Partial<StorageOptions> = {}): StorageOptions {
  return { dataDir, migrations, appVersion: '0.0.1', now: () => T, ...over };
}

/** Everything in a database file, in a stable order: the equivalent of `.dump`, for comparing before and after. */
function dump(path: string): string {
  const db = new Database(path, { readonly: true });
  try {
    const parts: string[] = [];
    const objects = db.prepare(`SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name`).all() as { type: string; name: string; sql: string | null }[];
    for (const o of objects) {
      parts.push(`${o.type} ${o.name}: ${o.sql ?? ''}`);
      if (o.type === 'table') parts.push(...(db.prepare(`SELECT * FROM "${o.name}"`).all() as object[]).map((r) => JSON.stringify(r)).sort());
    }
    return parts.join('\n');
  } finally {
    db.close();
  }
}

const dbFile = (dir: string): string => join(dir, 'review-queue.db');
const backups = (dir: string): string[] => (existsSync(join(dir, 'backups')) ? readdirSync(join(dir, 'backups')).sort() : []);
const marker = (dir: string): string => join(dir, 'run', 'migrating.json');

/** A database at version 2 with some rows, closed, as a previous run would leave it. */
async function atVersion2(dir: string): Promise<string> {
  const { db } = await openStorage(options(dir, [...MIGRATIONS, NOTES]));
  db.prepare(`INSERT INTO note (body) VALUES ('secret-row-value')`).run();
  db.close();
  return dump(dbFile(dir));
}

async function failure(p: Promise<unknown>): Promise<MigrationFailedError> {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(MigrationFailedError);
  return e as MigrationFailedError;
}

describe('opening the database', () => {
  it('creates a fresh database in WAL mode with the schema, meta and history, and no backup', async () => {
    const dir = tmp();
    const { db, from, to, backupPath } = await openStorage(options(dir, [...MIGRATIONS, NOTES]));
    try {
      expect({ from, to, backupPath }).toEqual({ from: 0, to: 2, backupPath: null });
      expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
      expect(db.pragma('busy_timeout', { simple: true })).toBe(5000);
      expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
      const meta = Object.fromEntries((db.prepare('SELECT key, value FROM meta').all() as { key: string; value: string }[]).map((r) => [r.key, r.value]));
      expect(meta).toMatchObject({ schema_version: '2', app_version: '0.0.1', created_at: String(T) });
      expect(meta['principal_id']).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
      expect((db.prepare('SELECT version, section FROM migration_history ORDER BY version').all())).toEqual([{ version: 1, section: 'storage' }, { version: 2, section: 'fixture' }]);
      expect(backups(dir)).toEqual([]);
      expect(existsSync(marker(dir))).toBe(false);
    } finally {
      db.close();
    }
  });

  it('keeps the same principal across starts and does nothing when nothing is pending', async () => {
    const dir = tmp();
    const first = await openStorage(options(dir, MIGRATIONS));
    const principal = (first.db.prepare(`SELECT value FROM meta WHERE key = 'principal_id'`).get() as { value: string }).value;
    first.db.close();
    const second = await openStorage(options(dir, MIGRATIONS, { appVersion: '0.0.2' }));
    expect((second.db.prepare(`SELECT value FROM meta WHERE key = 'principal_id'`).get() as { value: string }).value).toBe(principal);
    expect((second.db.prepare(`SELECT value FROM meta WHERE key = 'app_version'`).get() as { value: string }).value).toBe('0.0.2');
    expect(second).toMatchObject({ from: 1, to: 1, backupPath: null });
    expect(backups(dir)).toEqual([]);
    second.db.close();
  });

  it('refuses a database newer than the app, with a clear message and no change', async () => {
    const dir = tmp();
    const { db } = await openStorage(options(dir, [...MIGRATIONS, NOTES]));
    db.close();
    const before = dump(dbFile(dir));
    const e = await openStorage(options(dir, MIGRATIONS)).then(() => null, (x: unknown) => x);
    expect(e).toBeInstanceOf(NewerDatabaseError);
    expect((e as Error).message).toMatch(/schema version 2.*only knows version 1/s);
    expect((e as Error).message).toMatch(/newer version of PR Review Dash/);
    expect(dump(dbFile(dir))).toBe(before);
  });

  it('rejects migrations that are not numbered 1, 2, 3 in order', async () => {
    await expect(openStorage(options(tmp(), [...MIGRATIONS, { ...NOTES, version: 3 }]))).rejects.toThrow(/numbered/);
    await expect(openStorage(options(tmp(), [...MIGRATIONS, NOTES, NOTES]))).rejects.toThrow(/numbered/);
  });
});

describe('a process that must not migrate (the service and the worker; only the launcher migrates)', () => {
  it('opens a current database, and refuses one that needs migrating without touching it', async () => {
    const dir = tmp();
    const before = await atVersion2(dir);
    const ok = await openStorage(options(dir, [...MIGRATIONS, NOTES], { migrate: false }));
    expect(ok.to).toBe(2);
    ok.db.close();
    const e = await openStorage(options(dir, [...MIGRATIONS, NOTES, ADD_COLUMN], { migrate: false })).then(() => null, (x: unknown) => x);
    expect(e).toBeInstanceOf(NeedsMigrationError);
    expect((e as Error).message).toMatch(/prdash start/);
    expect(dump(dbFile(dir))).toBe(before);
    expect(backups(dir)).toEqual([]);
  });

  it('never restores or migrates while a migration marker is present', async () => {
    const dir = tmp();
    await atVersion2(dir);
    mkdirSync(join(dir, 'run'), { recursive: true });
    writeFileSync(marker(dir), JSON.stringify({ from: 2, to: 3, backupPath: join(dir, 'backups', 'x.db'), startedAt: T }));
    await expect(openStorage(options(dir, [...MIGRATIONS, NOTES], { migrate: false }))).rejects.toThrow(/in progress or was interrupted/);
    expect(existsSync(marker(dir))).toBe(true);
  });

  it('refuses a database that does not exist yet', async () => {
    await expect(openStorage(options(tmp(), MIGRATIONS, { migrate: false }))).rejects.toBeInstanceOf(NeedsMigrationError);
  });
});

describe('a successful upgrade', () => {
  it('backs up first, verifies the backup, applies in one transaction and records the history', async () => {
    const dir = tmp();
    const before = await atVersion2(dir);
    const { db, from, to, backupPath } = await openStorage(options(dir, [...MIGRATIONS, NOTES, ADD_COLUMN]));
    try {
      expect({ from, to }).toEqual({ from: 2, to: 3 });
      expect(backupPath).toBe(join(dir, 'backups', `prdash-2-3-${STAMP}.db`));
      expect(backups(dir)).toEqual([`prdash-2-3-${STAMP}.db`]);
      expect(dump(backupPath as string)).toBe(before);
      expect((db.prepare(`SELECT value FROM meta WHERE key = 'schema_version'`).get() as { value: string }).value).toBe('3');
      expect(db.prepare('SELECT backup_path FROM migration_history WHERE version = 3').get()).toEqual({ backup_path: backupPath });
      expect(db.prepare('SELECT pinned FROM note ORDER BY id').all()).toEqual([{ pinned: 1 }, { pinned: 0 }, { pinned: 0 }]);
      expect(existsSync(marker(dir))).toBe(false);
    } finally {
      db.close();
    }
  });

  it('stops before any migration when the backup does not verify, leaving the database untouched', async () => {
    const dir = tmp();
    const before = await atVersion2(dir);
    const e = await failure(
      openStorage(options(dir, [...MIGRATIONS, NOTES, ADD_COLUMN], { backupTo: (_db, dest) => Promise.resolve(void writeFileSync(dest, 'not a database')) })),
    );
    expect(e.report).toMatchObject({ restored: false, migration: null });
    expect(e.report.error).toMatch(/backup/i);
    expect(dump(dbFile(dir))).toBe(before);
    expect(existsSync(marker(dir))).toBe(false);
    expect(backups(dir).filter((f) => f.startsWith('prdash-2-3'))).toEqual([]);
  });
});

describe('a failed migration: backup, verify, restore, report', () => {
  it('restores the pre-migration content, keeps the failed file, and leaves history and version as they were', async () => {
    const dir = tmp();
    const before = await atVersion2(dir);
    const e = await failure(openStorage(options(dir, [...MIGRATIONS, NOTES, BROKEN])));

    expect(dump(dbFile(dir))).toBe(before);
    const r = e.report;
    expect(r).toMatchObject({ restored: true, from: 2, to: 3, migration: { version: 3, section: 'fixture' } });
    expect(r.error).toMatch(/no such table: nope/);
    expect(r.backupPath).toBe(join(dir, 'backups', `prdash-2-3-${STAMP}.db`));
    expect(r.failedDbPath).toBe(join(dir, 'backups', `prdash-failed-2-3-${STAMP}.db`));
    expect(backups(dir)).toEqual([`prdash-2-3-${STAMP}.db`, `prdash-failed-2-3-${STAMP}.db`]);
    expect(existsSync(marker(dir))).toBe(false);
    expect(dump(r.backupPath as string)).toBe(before);

    const db = new Database(dbFile(dir), { readonly: true });
    expect(db.prepare(`SELECT value FROM meta WHERE key = 'schema_version'`).get()).toEqual({ value: '2' });
    expect(db.prepare('SELECT version FROM migration_history ORDER BY version').all()).toEqual([{ version: 1 }, { version: 2 }]);
    db.close();

    // The report says what to do, in words a person can act on.
    expect(r.text).toMatch(/migration 3/i);
    expect(r.text).toContain('fixture');
    expect(r.text).toContain(r.backupPath);
    expect(r.text).toContain(r.failedDbPath);
    expect(r.text).toMatch(/previous version/i);
    expect(e.message).toBe(r.text);
  });

  it('can be started again on the old version afterwards', async () => {
    const dir = tmp();
    await atVersion2(dir);
    await failure(openStorage(options(dir, [...MIGRATIONS, NOTES, BROKEN])));
    const { db, to } = await openStorage(options(dir, [...MIGRATIONS, NOTES]));
    expect(to).toBe(2);
    db.close();
  });

  it('never overwrites an earlier failed file', async () => {
    const dir = tmp();
    await atVersion2(dir);
    await failure(openStorage(options(dir, [...MIGRATIONS, NOTES, BROKEN])));
    await failure(openStorage(options(dir, [...MIGRATIONS, NOTES, BROKEN])));
    expect(backups(dir).filter((f) => f.startsWith('prdash-failed-2-3'))).toHaveLength(2);
    expect(backups(dir).filter((f) => !f.startsWith('prdash-failed'))).toHaveLength(2);
  });

  it('logs the failure with paths and the error, and never row data', async () => {
    const dir = tmp();
    await atVersion2(dir);
    const dest = memoryDestination();
    await failure(openStorage(options(dir, [...MIGRATIONS, NOTES, BROKEN], { logs: createLoggerFactory({ destination: dest, level: 'debug' }) })));
    const entries = dest.entries();
    expect(entries.every((e) => e['ns'] === 'prdash:storage:migrate')).toBe(true);
    const failed = entries.find((e) => e['evt'] === 'migrate.failed');
    expect(failed).toBeDefined();
    expect(JSON.stringify(failed)).toContain('backups');
    expect(dest.text()).not.toContain('secret-row-value');
    expect(entries.map((e) => e['evt'])).toEqual(expect.arrayContaining(['migrate.backup', 'migrate.failed', 'migrate.restored']));
  });
});

describe('a process that died mid-migration', () => {
  /** What a killed upgrade leaves: the backup, the marker, and a live database that is half way. */
  async function killedMidMigration(dir: string): Promise<{ before: string; backup: string }> {
    const before = await atVersion2(dir);
    mkdirSync(join(dir, 'backups'), { recursive: true });
    mkdirSync(join(dir, 'run'), { recursive: true });
    const backup = join(dir, 'backups', `prdash-2-3-${STAMP}.db`);
    const live = new Database(dbFile(dir));
    await live.backup(backup);
    writeFileSync(marker(dir), JSON.stringify({ from: 2, to: 3, backupPath: backup, startedAt: T }));
    live.exec(`UPDATE note SET body = 'half-done'; UPDATE meta SET value = '3' WHERE key = 'schema_version'`);
    live.close();
    return { before, backup };
  }

  it('restores the backup on the next start and reports it', async () => {
    const dir = tmp();
    const { before, backup } = await killedMidMigration(dir);
    const e = await failure(openStorage(options(dir, [...MIGRATIONS, NOTES, ADD_COLUMN])));
    expect(dump(dbFile(dir))).toBe(before);
    expect(e.report).toMatchObject({ restored: true, from: 2, to: 3, migration: null, backupPath: backup });
    expect(e.report.failedDbPath).toMatch(/prdash-failed-2-3-/);
    expect(existsSync(e.report.failedDbPath as string)).toBe(true);
    expect(existsSync(marker(dir))).toBe(false);
    expect(existsSync(backup)).toBe(true);
  });

  it('restores nothing and says so when the backup is corrupt, leaving every file where it is', async () => {
    const dir = tmp();
    const { backup } = await killedMidMigration(dir);
    writeFileSync(backup, 'corrupt');
    const liveBefore = readFileSync(dbFile(dir));
    const e = await failure(openStorage(options(dir, [...MIGRATIONS, NOTES, ADD_COLUMN])));
    expect(e.report).toMatchObject({ restored: false, backupPath: backup, failedDbPath: null });
    expect(e.report.text).toMatch(/nothing was restored/i);
    expect(readFileSync(dbFile(dir)).equals(liveBefore)).toBe(true);
    expect(readFileSync(backup, 'utf8')).toBe('corrupt');
    expect(backups(dir)).toEqual([`prdash-2-3-${STAMP}.db`]);
  });

  it('restores nothing and says so when the backup is missing', async () => {
    const dir = tmp();
    const { backup } = await killedMidMigration(dir);
    rmSync(backup);
    const liveBefore = readFileSync(dbFile(dir));
    const e = await failure(openStorage(options(dir, [...MIGRATIONS, NOTES, ADD_COLUMN])));
    expect(e.report).toMatchObject({ restored: false, failedDbPath: null });
    expect(e.report.text).toMatch(/backup .* (missing|not found)/i);
    expect(readFileSync(dbFile(dir)).equals(liveBefore)).toBe(true);
    expect(backups(dir)).toEqual([]);
  });

  it('refuses a backup taken at the wrong schema version', async () => {
    const dir = tmp();
    const { backup } = await killedMidMigration(dir);
    const wrong = new Database(backup);
    wrong.exec(`UPDATE meta SET value = '1' WHERE key = 'schema_version'`);
    wrong.close();
    const e = await failure(openStorage(options(dir, [...MIGRATIONS, NOTES, ADD_COLUMN])));
    expect(e.report.restored).toBe(false);
  });
});

describe('the activity and settings tables (migrations 3 and 4)', () => {
  it('upgrade a version 2 database in one step, with a backup, and keep what was there', async () => {
    const dir = tmp();
    const first = await openStorage(options(dir, ALL_MIGRATIONS.slice(0, 2)));
    first.db.prepare("INSERT INTO meta (key, value) VALUES ('probe', 'kept')").run();
    first.db.close();
    const up = await openStorage(options(dir, ALL_MIGRATIONS.slice(0, 4), { appVersion: '0.0.2' }));
    expect([up.from, up.to]).toEqual([2, 4]);
    expect(up.backupPath).toMatch(/prdash-2-4-/);
    const tables = (up.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
    expect(tables).toEqual(expect.arrayContaining(['activity_entry', 'setting_override']));
    expect(up.db.prepare("SELECT value FROM meta WHERE key = 'probe'").get()).toEqual({ value: 'kept' });
    up.db.close();
  });
});
