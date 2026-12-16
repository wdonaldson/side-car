import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Migration } from '@prdash/contracts';
import { createLoggerFactory, memoryDestination } from '@prdash/core';
import { afterEach, describe, expect, it } from 'vitest';
import { MIGRATIONS, NewerDatabaseError, openStorage } from '../../storage/index.js';
import { assertNotNewer, checkDatabaseVersion, compareSemver, describeVersions, parseSemver } from '../version-guard.js';
import { startService, startWorker } from '../process.js';

// ADR-0020: semver for the app, an integer for the schema, and an older build never opens a newer database.

const dirs: string[] = [];
const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (stops.length > 0) await (stops.pop() as () => Promise<void>)();
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'prdash-guard-'));
  dirs.push(d);
  return d;
};
const T0 = Date.parse('2026-03-02T10:00:00Z');
const EXTRA: Migration = { version: MIGRATIONS.length + 1, section: 'fixture', up: 'CREATE TABLE from_the_future (id INTEGER PRIMARY KEY);' };
const logs = (): ReturnType<typeof createLoggerFactory> => createLoggerFactory({ destination: memoryDestination() });

async function writtenBy(dir: string, appVersion: string, migrations: readonly Migration[] = MIGRATIONS): Promise<void> {
  const { db } = await openStorage({ dataDir: dir, migrations, appVersion, now: () => T0 });
  db.close();
}

describe('semver', () => {
  it('parses major.minor.patch with an optional pre-release, and rejects the rest', () => {
    expect(parseSemver('1.2.3')).toMatchObject({ major: 1, minor: 2, patch: 3, pre: [] });
    expect(parseSemver('1.2.3-beta.1')).toMatchObject({ pre: ['beta', '1'] });
    for (const bad of ['1.2', 'v1.2.3', '1.2.3.4', '01.2.3', 'x', '']) expect(parseSemver(bad), bad).toBeUndefined();
  });

  it('orders by the semver rules: numbers numerically, a release after its pre-releases', () => {
    expect(compareSemver('1.2.3', '1.2.3')).toBe(0);
    expect(compareSemver('1.2.10', '1.2.9')).toBe(1);
    expect(compareSemver('0.9.0', '0.10.0')).toBe(-1);
    expect(compareSemver('2.0.0', '1.99.99')).toBe(1);
    expect(compareSemver('1.0.0-rc.1', '1.0.0')).toBe(-1);
    expect(compareSemver('1.0.0-alpha', '1.0.0-beta')).toBe(-1);
    expect(compareSemver('1.0.0-rc.2', '1.0.0-rc.10')).toBe(-1);
    expect(compareSemver('1.0.0-1', '1.0.0-alpha')).toBe(-1);
    expect(compareSemver('1.0.0', 'garbage')).toBeUndefined();
  });
});

describe('checking the database before anything starts', () => {
  it('a data folder with no database is new', () => {
    expect(checkDatabaseVersion({ dataDir: tmp(), migrations: MIGRATIONS, appVersion: '0.1.0' })).toEqual({ kind: 'new', known: MIGRATIONS.length });
  });

  it('a current database is current, and says which app opened it', async () => {
    const dir = tmp();
    await writtenBy(dir, '0.1.0');
    expect(checkDatabaseVersion({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.1.0' })).toEqual({ kind: 'current', schema: MIGRATIONS.length, known: MIGRATIONS.length, lastOpenedBy: '0.1.0' });
  });

  it('an older database needs migrating', async () => {
    const dir = tmp();
    await writtenBy(dir, '0.1.0', MIGRATIONS.slice(0, 2));
    expect(checkDatabaseVersion({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.2.0' })).toMatchObject({ kind: 'needs-migration', schema: 2, known: MIGRATIONS.length, lastOpenedBy: '0.1.0' });
  });

  it('a newer database is refused with a message that names both versions and says nothing was changed', async () => {
    const dir = tmp();
    await writtenBy(dir, '0.3.0', [...MIGRATIONS, EXTRA]);
    const check = checkDatabaseVersion({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.2.0' });
    expect(check).toMatchObject({ kind: 'newer', schema: MIGRATIONS.length + 1, known: MIGRATIONS.length, lastOpenedBy: '0.3.0' });
    let thrown: unknown;
    try {
      assertNotNewer(check);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(NewerDatabaseError);
    const message = (thrown as Error).message;
    expect(message).toContain(`schema version ${MIGRATIONS.length + 1}`);
    expect(message).toContain('0.3.0');
    expect(message).toContain('prdash rollback');
    expect(message).toMatch(/Nothing was changed/);
    // The other kinds pass.
    expect(() => assertNotNewer({ kind: 'new', known: 1 })).not.toThrow();
  });

  it('reading is read-only: the database file is untouched', async () => {
    const dir = tmp();
    await writtenBy(dir, '0.3.0', [...MIGRATIONS, EXTRA]);
    const file = join(dir, 'review-queue.db');
    const before = readFileSync(file);
    checkDatabaseVersion({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.2.0' });
    expect(readFileSync(file).equals(before)).toBe(true);
  });

  it('an older app on a same-schema database is allowed, with a note, so a patch downgrade is not blocked', async () => {
    const dir = tmp();
    await writtenBy(dir, '0.2.5');
    const text = describeVersions({ appVersion: '0.2.0', check: checkDatabaseVersion({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.2.0' }) });
    expect(text).toContain('prdash 0.2.0');
    expect(text).toContain(`schema ${MIGRATIONS.length}`);
    expect(text).toMatch(/last opened by 0\.2\.5.*newer/s);
  });

  it('describes a new install and a database that needs an upgrade', async () => {
    expect(describeVersions({ appVersion: '0.1.0', check: checkDatabaseVersion({ dataDir: tmp(), migrations: MIGRATIONS, appVersion: '0.1.0' }) })).toMatch(/no database yet/);
    const dir = tmp();
    await writtenBy(dir, '0.1.0', MIGRATIONS.slice(0, 1));
    expect(describeVersions({ appVersion: '0.2.0', check: checkDatabaseVersion({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.2.0' }) })).toMatch(/schema 1.*needs upgrading.*prdash upgrade/s);
  });
});

describe('an older build started on a newer database (the processes PM2 runs)', () => {
  it('the worker refuses, and changes nothing', async () => {
    const dir = tmp();
    await writtenBy(dir, '0.3.0', [...MIGRATIONS, EXTRA]);
    const before = readFileSync(join(dir, 'review-queue.db'));
    await expect(startWorker({ dataDir: dir, appVersion: '0.2.0', now: () => T0, schedule: () => () => undefined, logs: logs() })).rejects.toBeInstanceOf(NewerDatabaseError);
    expect(readFileSync(join(dir, 'review-queue.db')).equals(before)).toBe(true);
  });

  it('the service refuses too, before it binds a port', async () => {
    const dir = tmp();
    await writtenBy(dir, '0.3.0', [...MIGRATIONS, EXTRA]);
    await expect(startService({ dataDir: dir, token: 'test-token-0123456789', port: 0, webRoot: join(dir, 'no-web'), now: () => T0, logs: logs() })).rejects.toBeInstanceOf(NewerDatabaseError);
  });

  it('the service still starts on a data folder with no database yet', async () => {
    const dir = tmp();
    const service = await startService({ dataDir: dir, token: 'test-token-0123456789', port: 0, webRoot: join(dir, 'no-web'), now: () => T0, logs: logs() });
    stops.push(() => service.stop());
    expect(service.url).toMatch(/^http:/);
  });
});
