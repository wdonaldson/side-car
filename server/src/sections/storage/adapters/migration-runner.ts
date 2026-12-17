import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Migration } from '@prdash/contracts';
import type { Logger, LoggerFactory } from '@prdash/core';
import Database from 'better-sqlite3';
import { createUlids } from '../domain/ulid.js';

/**
 * Opens the one SQLite file and brings it to the current schema: backup, verify, apply, and on failure verify,
 * restore and report, in that order (ADR-0010). One code path serves a failed migration, a process that died
 * mid-migration (`run/migrating.json` still there), a corrupt backup and a missing backup. It runs in `storage`,
 * before the service or the worker serves anything, with no other connection open (single instance, ADR-0009).
 */

export interface StorageOptions {
  /** `~/.review-queue` by default in the launcher. Holds the database, `backups/` and `run/`. */
  dataDir: string;
  dbPath?: string;
  migrations: readonly Migration[];
  appVersion: string;
  now: () => number;
  /** False for the service and the worker: they open a current database, never migrate one (the launcher does, before they start). */
  migrate?: boolean;
  logs?: LoggerFactory;
  /** Replaces the SQLite backup API; tests use it to produce a bad backup. */
  backupTo?: (db: Database.Database, dest: string) => Promise<unknown>;
}

export interface OpenedStorage {
  db: Database.Database;
  from: number;
  to: number;
  /** The verified backup taken before migrating; null when nothing was migrated or the database was new. */
  backupPath: string | null;
}

export interface MigrationReport {
  restored: boolean;
  from: number;
  to: number;
  /** The migration that threw; null when the process died, or the backup itself failed. */
  migration: { version: number; section: string } | null;
  error: string;
  backupPath: string | null;
  failedDbPath: string | null;
  /** What to show on the terminal and in `prdash logs`. */
  text: string;
}

export class MigrationFailedError extends Error {
  constructor(readonly report: MigrationReport) {
    super(report.text);
    this.name = 'MigrationFailedError';
  }
}

export class NeedsMigrationError extends Error {
  constructor(readonly found: number, readonly needed: number) {
    super(`The database is at schema version ${found} but this build needs ${needed}. Run \`prdash start\`, which backs up and migrates it first. Nothing was changed.`);
    this.name = 'NeedsMigrationError';
  }
}

export class NewerDatabaseError extends Error {
  constructor(readonly found: number, readonly known: number, readonly writtenBy?: string) {
    super(
      `This database is at schema version ${found} but this build only knows version ${known}. It was written by a newer version of PR Review Dash${writtenBy === undefined ? '' : ` (${writtenBy})`}. ` +
        `Start that version, or run \`prdash rollback\` to go back to the backup taken before the upgrade. Nothing was changed.`,
    );
    this.name = 'NewerDatabaseError';
  }
}

interface Marker { from: number; to: number; backupPath: string; startedAt: number }

const stamp = (ms: number): string => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** A path that does not exist yet: the wanted one, or the same with `-2`, `-3` before the extension. Never overwrites. */
function freshPath(wanted: string): string {
  if (!existsSync(wanted)) return wanted;
  const dot = wanted.lastIndexOf('.');
  for (let n = 2; ; n++) {
    const candidate = `${wanted.slice(0, dot)}-${n}${wanted.slice(dot)}`;
    if (!existsSync(candidate)) return candidate;
  }
}

function fsyncFile(path: string): void {
  const fd = openSync(path, 'r+');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function readSchemaVersion(db: Database.Database): number {
  const has = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'`).get();
  if (!has) return 0;
  const row = db.prepare(`SELECT value FROM meta WHERE key = 'schema_version'`).get() as { value: string } | undefined;
  return row === undefined ? 0 : Number(row.value);
}

/** Opens a database file read-only and checks it: `integrity_check` is `ok` and `meta.schema_version` is `expected`. Returns the problem, or null. */
function verify(path: string, expected: number): string | null {
  if (!existsSync(path)) return `The backup ${path} was not found.`;
  // Opening a WAL-mode file creates -wal and -shm beside it; remove the ones this check made.
  const sidecars = ['-wal', '-shm'].filter((s) => !existsSync(path + s));
  let db: Database.Database | undefined;
  try {
    db = new Database(path, { readonly: true });
    const check = db.pragma('integrity_check', { simple: true });
    if (check !== 'ok') return `The backup ${path} failed its integrity check (${String(check)}).`;
    const version = readSchemaVersion(db);
    if (version !== expected) return `The backup ${path} is at schema version ${version}, not ${expected}.`;
    return null;
  } catch (e) {
    return `The backup ${path} could not be opened as a database (${message(e)}).`;
  } finally {
    db?.close();
    for (const s of sidecars) rmSync(path + s, { force: true });
  }
}

function checkMigrations(migrations: readonly Migration[]): void {
  migrations.forEach((m, i) => {
    if (m.version !== i + 1) throw new Error(`Migrations must be numbered 1, 2, 3 in order with no gaps or repeats; found version ${m.version} at position ${i + 1}.`);
  });
}

function configure(db: Database.Database): void {
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  db.pragma('foreign_keys = ON');
  db.pragma('synchronous = NORMAL');
}

export async function openStorage(opts: StorageOptions): Promise<OpenedStorage> {
  checkMigrations(opts.migrations);
  const dbPath = opts.dbPath ?? join(opts.dataDir, 'review-queue.db');
  const backupsDir = join(opts.dataDir, 'backups');
  const markerPath = join(opts.dataDir, 'run', 'migrating.json');
  const log: Logger | undefined = opts.logs?.log('prdash:storage:migrate');
  mkdirSync(backupsDir, { recursive: true });
  mkdirSync(join(opts.dataDir, 'run'), { recursive: true });
  const latest = opts.migrations.length;
  const time = stamp(opts.now());

  const report = (r: Omit<MigrationReport, 'text'>): MigrationReport => {
    const lines: string[] = [];
    lines.push(
      r.migration
        ? `Migration ${r.migration.version} (${r.migration.section}) failed while upgrading the database from schema ${r.from} to ${r.to}: ${r.error}`
        : `The upgrade of the database from schema ${r.from} to ${r.to} did not complete: ${r.error}`,
    );
    lines.push(r.backupPath ? `Backup: ${r.backupPath}` : 'Backup: none was taken.');
    if (r.restored) {
      lines.push(`The database was restored from the backup. The failed database was kept for diagnosis: ${r.failedDbPath ?? 'n/a'}`);
      lines.push('What to do: run the previous version of PR Review Dash, which opens the restored database, or send a diagnostics bundle (prdash diag).');
    } else if (r.failedDbPath === null && r.backupPath !== null && /not found|integrity|could not be opened|schema version/.test(r.error)) {
      lines.push('Nothing was restored: the backup could not be used, so every file was left where it is.');
      lines.push('What to do: do not delete anything in the data directory. Run the previous version of PR Review Dash or send a diagnostics bundle (prdash diag).');
    } else {
      lines.push('Nothing was changed in the live database.');
      lines.push('What to do: run the previous version of PR Review Dash, or send a diagnostics bundle (prdash diag).');
    }
    return { ...r, text: lines.join('\n') };
  };

  /** Moves the failed database aside, copies the verified backup into place, and checks the result. */
  const restore = (marker: Marker, error: string, migration: MigrationReport['migration']): MigrationReport => {
    const base = { from: marker.from, to: marker.to, migration, error, backupPath: marker.backupPath };
    const problem = verify(marker.backupPath, marker.from);
    if (problem !== null) {
      log?.error('migrate.not-restored', { from: marker.from, to: marker.to, backupPath: marker.backupPath, problem });
      return report({ ...base, restored: false, failedDbPath: null, error: `${error} ${problem}`.trim() });
    }
    const failedDbPath = freshPath(join(backupsDir, `prdash-failed-${marker.from}-${marker.to}-${time}.db`));
    for (const suffix of ['', '-wal', '-shm']) {
      if (existsSync(dbPath + suffix)) renameSync(dbPath + suffix, failedDbPath + suffix);
    }
    const temp = `${dbPath}.restoring`;
    copyFileSync(marker.backupPath, temp);
    fsyncFile(temp);
    renameSync(temp, dbPath);
    const check = verify(dbPath, marker.from);
    if (check !== null) {
      log?.error('migrate.not-restored', { from: marker.from, to: marker.to, backupPath: marker.backupPath, failedDbPath, problem: check });
      return report({ ...base, restored: false, failedDbPath, error: `${error} The restored file did not verify: ${check}` });
    }
    rmSync(markerPath, { force: true });
    log?.warn('migrate.restored', { from: marker.from, to: marker.to, backupPath: marker.backupPath, failedDbPath });
    return report({ ...base, restored: true, failedDbPath });
  };

  const fail = (r: MigrationReport): never => {
    log?.error('migrate.failed', { from: r.from, to: r.to, migration: r.migration, error: r.error, backupPath: r.backupPath, failedDbPath: r.failedDbPath, restored: r.restored });
    throw new MigrationFailedError(r);
  };

  // A marker left behind means the last start died mid-migration: restore, then refuse to start.
  if (existsSync(markerPath) && opts.migrate === false) {
    throw new Error('A migration is in progress or was interrupted. Run `prdash start`, which restores from the backup if it has to. Nothing was changed.');
  }
  if (existsSync(markerPath)) {
    const marker = JSON.parse(readFileSync(markerPath, 'utf8')) as Marker;
    log?.warn('migrate.interrupted', { from: marker.from, to: marker.to, backupPath: marker.backupPath });
    return fail(restore(marker, 'The previous start was interrupted in the middle of a migration.', null));
  }

  if (opts.migrate === false && !existsSync(dbPath)) throw new NeedsMigrationError(0, opts.migrations.length);
  const db = new Database(dbPath);
  configure(db);
  const from = readSchemaVersion(db);
  const tables = (db.prepare(`SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'`).get() as { n: number }).n;
  if (from === 0 && tables > 0) {
    db.close();
    throw new Error(`${dbPath} is not a PR Review Dash database (it has tables but no schema version).`);
  }
  if (from > latest) {
    const writtenBy = (db.prepare(`SELECT value FROM meta WHERE key = 'app_version'`).get() as { value: string } | undefined)?.value;
    db.close();
    throw new NewerDatabaseError(from, latest, writtenBy);
  }

  const pending = opts.migrations.filter((m) => m.version > from);
  const ensureMeta = (): void => {
    const set = db.prepare(`INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING`);
    set.run('created_at', String(opts.now()));
    set.run('principal_id', createUlids({ now: opts.now })());
    db.prepare(`INSERT INTO meta (key, value) VALUES ('app_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(opts.appVersion);
  };
  if (pending.length > 0 && opts.migrate === false) {
    db.close();
    throw new NeedsMigrationError(from, latest);
  }
  if (pending.length === 0) {
    ensureMeta();
    return { db, from, to: from, backupPath: null };
  }

  const to = latest;
  const fresh = from === 0;
  let backupPath: string | null = null;

  if (!fresh) {
    // 1. Backup, verified before it gets its final name.
    const finalPath = freshPath(join(backupsDir, `prdash-${from}-${to}-${time}.db`));
    const temp = join(backupsDir, `tmp-${stamp(opts.now())}-${process.pid}.db`);
    const marker: Marker = { from, to, backupPath: finalPath, startedAt: opts.now() };
    writeFileSync(markerPath, JSON.stringify(marker));
    try {
      await (opts.backupTo ? opts.backupTo(db, temp) : db.backup(temp));
    } catch (e) {
      rmSync(temp, { force: true });
      rmSync(markerPath, { force: true });
      db.close();
      return fail(report({ restored: false, from, to, migration: null, error: `The backup could not be taken: ${message(e)}`, backupPath: null, failedDbPath: null }));
    }
    const problem = verify(temp, from);
    if (problem !== null) {
      rmSync(temp, { force: true });
      rmSync(markerPath, { force: true });
      db.close();
      return fail(report({ restored: false, from, to, migration: null, error: `The backup did not verify, so nothing was migrated. ${problem}`, backupPath: null, failedDbPath: null }));
    }
    renameSync(temp, finalPath);
    backupPath = finalPath;
    log?.info('migrate.backup', { from, to, backupPath });
  }

  // 2. Apply every pending migration in one transaction.
  let current: Migration | null = null;
  try {
    db.transaction(() => {
      for (const m of pending) {
        current = m;
        db.exec(m.up);
        db.prepare('INSERT INTO migration_history (version, section, applied_at, app_version, backup_path) VALUES (?, ?, ?, ?, ?)').run(m.version, m.section, opts.now(), opts.appVersion, backupPath);
      }
      db.prepare(`INSERT INTO meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(String(to));
    })();
  } catch (e) {
    db.close();
    const failing = current as Migration | null;
    const migration = failing ? { version: failing.version, section: failing.section } : null;
    if (fresh || backupPath === null) {
      // A new database has nothing to restore: start again from nothing.
      for (const suffix of ['', '-wal', '-shm']) rmSync(dbPath + suffix, { force: true });
      return fail(report({ restored: false, from, to, migration, error: message(e), backupPath: null, failedDbPath: null }));
    }
    // 3. Verify, then restore (the same path as a process that died).
    return fail(restore({ from, to, backupPath, startedAt: opts.now() }, message(e), migration));
  }

  rmSync(markerPath, { force: true });
  ensureMeta();
  log?.info('migrate.done', { from, to, backupPath });
  return { db, from, to, backupPath };
}

/**
 * How many of `migrations` the database at `dbPath` has not had yet, read-only. A path with no file needs all of them
 * (a fresh install). The launcher asks this to know whether an upgrade is coming before it drains the worker.
 */
export function pendingMigrations(dbPath: string, migrations: readonly Migration[]): number {
  if (!existsSync(dbPath)) return migrations.length;
  const db = new Database(dbPath, { readonly: true });
  try {
    const current = readSchemaVersion(db);
    return migrations.filter((m) => m.version > current).length;
  } catch {
    return migrations.length;
  } finally {
    db.close();
  }
}

/**
 * Opening a WAL-mode file read-only creates -wal and -shm beside it, and a read-only connection cannot remove them. Nothing
 * here removes them by hand: another process may have opened the database since the read began (the worker and the service
 * start while the launcher and the About screen read), and a live database that loses its -wal and -shm hides every later
 * write from every other connection for good (#212). Instead, after the read, open the file for writing and close it: SQLite
 * itself checkpoints and removes the two files when that was the last connection, atomically, and leaves them when it was not.
 */
function tidyAfterRead(path: string, createdSidecars: boolean): void {
  if (!createdSidecars) return;
  try {
    const db = new Database(path, { fileMustExist: true });
    try {
      db.pragma('busy_timeout = 0');
      db.pragma('user_version', { simple: true });
    } finally {
      db.close();
    }
  } catch {
    // Busy, or not writable: the files stay, which is harmless. SQLite clears them when the last writer closes.
  }
}

/** The schema version and the app version that last opened the database at `path`, read-only; undefined when there is no file. A file that is not ours reads as schema 0. */
export function readDatabaseVersions(path: string): { schema: number; appVersion?: string } | undefined {
  if (!existsSync(path)) return undefined;
  const createdSidecars = !existsSync(`${path}-wal`) && !existsSync(`${path}-shm`);
  let db: Database.Database | undefined;
  try {
    db = new Database(path, { readonly: true });
    const schema = readSchemaVersion(db);
    const row = schema === 0 ? undefined : (db.prepare(`SELECT value FROM meta WHERE key = 'app_version'`).get() as { value: string } | undefined);
    return row === undefined ? { schema } : { schema, appVersion: row.value };
  } catch {
    return { schema: 0 };
  } finally {
    db?.close();
    tidyAfterRead(path, createdSidecars);
  }
}

export interface MigrationRecord {
  version: number;
  section: string;
  appliedAt: number;
  appVersion: string;
}

/** The latest rows of `migration_history`, newest first. Read-only; an unreadable or missing database gives none. The backup path is not returned. */
export function readMigrationHistory(path: string, limit = 5): MigrationRecord[] {
  if (!existsSync(path)) return [];
  const createdSidecars = !existsSync(`${path}-wal`) && !existsSync(`${path}-shm`);
  let db: Database.Database | undefined;
  try {
    db = new Database(path, { readonly: true });
    const rows = db.prepare('SELECT version, section, applied_at, app_version FROM migration_history ORDER BY version DESC LIMIT ?').all(limit) as { version: number; section: string; applied_at: number; app_version: string }[];
    return rows.map((r) => ({ version: r.version, section: r.section, appliedAt: r.applied_at, appVersion: r.app_version }));
  } catch {
    return [];
  } finally {
    db?.close();
    tidyAfterRead(path, createdSidecars);
  }
}

export interface BackupInfo {
  path: string;
  name: string;
  /** The schema version the backup holds: the version before the migration it was taken for. */
  schema: number;
  /** The app version that last opened the database before it was backed up. */
  appVersion?: string;
  takenAt: number;
}

const BACKUP_NAME = /^prdash-\d+-\d+-\d{8}T\d{6}Z(-\d+)?\.db$/;

/** The pre-migration backups in `<dataDir>/backups`, newest first. Failed and rolled-back databases kept for diagnosis are not backups. */
export function listBackups(dataDir: string): BackupInfo[] {
  const dir = join(dataDir, 'backups');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => BACKUP_NAME.test(name))
    .map((name) => {
      const path = join(dir, name);
      const versions = readDatabaseVersions(path) ?? { schema: 0 };
      return { path, name, schema: versions.schema, ...(versions.appVersion === undefined ? {} : { appVersion: versions.appVersion }), takenAt: statSync(path).mtimeMs };
    })
    .sort((a, b) => b.takenAt - a.takenAt || b.name.localeCompare(a.name));
}

export class RollbackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RollbackError';
  }
}

export interface RollbackOptions {
  dataDir: string;
  now: () => number;
  /** A backup's file name (or its path, which must be in the backups folder). The newest one by default. */
  backup?: string;
}

export interface RollbackResult {
  backupPath: string;
  schema: number;
  /** The app version that wrote the backup: the one to install again. */
  appVersion?: string;
  /** Where the database that was replaced is kept. */
  keptAs: string;
}

/**
 * Undoes an upgrade (ADR-0020): verifies the backup, moves the current database aside (never deletes it), copies the
 * backup into place and verifies the result. Nothing may have the database open; the launcher stops everything first.
 */
export function rollbackToBackup(opts: RollbackOptions): RollbackResult {
  const backupsDir = join(opts.dataDir, 'backups');
  const dbPath = join(opts.dataDir, 'review-queue.db');
  if (existsSync(join(opts.dataDir, 'run', 'migrating.json'))) {
    throw new RollbackError('A migration was interrupted. Run `prdash start`, which restores the database from its backup itself. Nothing was changed.');
  }
  let chosen: { path: string; schema: number; appVersion?: string };
  if (opts.backup === undefined) {
    const [newest] = listBackups(opts.dataDir);
    if (newest === undefined) throw new RollbackError(`There is no backup to go back to: ${backupsDir} holds none. Nothing was changed.`);
    chosen = newest;
  } else {
    const path = resolve(backupsDir, opts.backup);
    if (dirname(path) !== resolve(backupsDir)) throw new RollbackError(`${opts.backup} is not in the backups folder (${backupsDir}). Nothing was changed.`);
    const versions = readDatabaseVersions(path);
    if (versions === undefined) throw new RollbackError(`There is no backup ${path}. Nothing was changed.`);
    chosen = { path, ...versions };
  }
  const problem = verify(chosen.path, chosen.schema);
  if (problem !== null || chosen.schema === 0) {
    throw new RollbackError(`${problem ?? `The backup ${chosen.path} is not a PR Review Dash database.`} Nothing was changed.`);
  }

  const current = readDatabaseVersions(dbPath)?.schema ?? 0;
  const keptAs = freshPath(join(backupsDir, `prdash-rolledback-${current}-${chosen.schema}-${stamp(opts.now())}.db`));
  for (const suffix of ['', '-wal', '-shm']) {
    if (existsSync(dbPath + suffix)) renameSync(dbPath + suffix, keptAs + suffix);
  }
  const temp = `${dbPath}.restoring`;
  copyFileSync(chosen.path, temp);
  fsyncFile(temp);
  renameSync(temp, dbPath);
  const check = verify(dbPath, chosen.schema);
  if (check !== null) throw new RollbackError(`The restored database did not verify: ${check} The database that was replaced is kept as ${keptAs}.`);
  return { backupPath: chosen.path, schema: chosen.schema, ...(chosen.appVersion === undefined ? {} : { appVersion: chosen.appVersion }), keptAs };
}
