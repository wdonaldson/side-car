import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Migration } from '@prdash/contracts';
import { createApiClient, type VersionResponse } from '@prdash/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../../app.js';
import { MIGRATIONS, openStorage, readMigrationHistory } from '../../storage/index.js';
import { describeDatabase } from '../about-database.js';

// T049 (AC-F00-6.1): the running version, the schema and where it stands, and the latest migrations, for About and Settings.

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'prdash-about-db-'));
  dirs.push(d);
  return d;
};
const T0 = Date.parse('2026-03-02T10:00:00Z');
const FUTURE: Migration = { version: MIGRATIONS.length + 1, section: 'fixture', up: 'CREATE TABLE from_the_future (id INTEGER PRIMARY KEY);' };

async function writtenBy(dir: string, appVersion: string, migrations: readonly Migration[] = MIGRATIONS): Promise<void> {
  const { db } = await openStorage({ dataDir: dir, migrations, appVersion, now: () => T0 });
  db.close();
}

describe('describeDatabase', () => {
  it('says nothing when there is no database yet', () => {
    expect(describeDatabase({ dataDir: tmp(), migrations: MIGRATIONS, appVersion: '1.0.0' })).toBeUndefined();
  });

  it('a database at this build is current, with the latest migrations newest first and no backup path', async () => {
    const dir = tmp();
    await writtenBy(dir, '1.0.0');
    const info = describeDatabase({ dataDir: dir, migrations: MIGRATIONS, appVersion: '1.0.0' });
    expect(info).toMatchObject({ version: MIGRATIONS.length, known: MIGRATIONS.length, state: 'current', lastOpenedBy: '1.0.0' });
    expect(info?.migrations.length).toBeGreaterThan(0);
    expect(info?.migrations.length).toBeLessThanOrEqual(5);
    expect(info?.migrations[0]).toEqual({ version: MIGRATIONS.length, section: MIGRATIONS[MIGRATIONS.length - 1]?.section, appliedAt: T0, appVersion: '1.0.0' });
    const versions = info?.migrations.map((m) => m.version) ?? [];
    expect(versions).toEqual([...versions].sort((a, b) => b - a));
    expect(JSON.stringify(info)).not.toContain('backup');
  });

  it('a database behind this build has migrations pending', async () => {
    const dir = tmp();
    await writtenBy(dir, '0.9.0', MIGRATIONS.slice(0, 1));
    const info = describeDatabase({ dataDir: dir, migrations: MIGRATIONS, appVersion: '1.0.0' });
    expect(info).toMatchObject({ version: 1, known: MIGRATIONS.length, state: 'migrations-pending', lastOpenedBy: '0.9.0' });
  });

  it('a database ahead of this build is newer, and says which version last opened it', async () => {
    const dir = tmp();
    await writtenBy(dir, '2.0.0', [...MIGRATIONS, FUTURE]);
    const info = describeDatabase({ dataDir: dir, migrations: MIGRATIONS, appVersion: '1.0.0' });
    expect(info).toMatchObject({ version: FUTURE.version, known: MIGRATIONS.length, state: 'newer', lastOpenedBy: '2.0.0' });
    expect(info?.migrations[0]).toMatchObject({ version: FUTURE.version, section: 'fixture', appVersion: '2.0.0' });
  });

  it('only reads: no file is made or changed beside the database', async () => {
    const dir = tmp();
    await writtenBy(dir, '1.0.0');
    const before = readdirSync(dir).sort();
    describeDatabase({ dataDir: dir, migrations: MIGRATIONS, appVersion: '1.0.0' });
    expect(readdirSync(dir).sort()).toEqual(before);
  });
});

describe('readMigrationHistory', () => {
  it('limits and orders, and gives none for a missing or unreadable file', async () => {
    const dir = tmp();
    expect(readMigrationHistory(join(dir, 'review-queue.db'))).toEqual([]);
    await writtenBy(dir, '1.0.0');
    const path = join(dir, 'review-queue.db');
    expect(readMigrationHistory(path, 2)).toHaveLength(Math.min(2, MIGRATIONS.length));
    expect(readMigrationHistory(path, 100).map((m) => m.version)).toEqual(MIGRATIONS.map((m) => m.version).reverse());
  });
});

describe('GET /api/v1/version with a database', () => {
  it('reports the app version and the schema, read at request time', async () => {
    const dir = tmp();
    await writtenBy(dir, '1.0.0', MIGRATIONS.slice(0, 1));
    const app = await buildApp({
      token: 't',
      webRoot: '/nonexistent-web-root',
      about: { dataDir: '~/.review-queue', database: () => describeDatabase({ dataDir: dir, migrations: MIGRATIONS, appVersion: '1.0.0' }) },
    });
    const api = createApiClient({
      fetch: (async (url: string) => {
        const res = await app.inject({ url, cookies: { prdash_token_80: 't' } });
        return new Response(res.body, { status: res.statusCode });
      }) as typeof fetch,
    });
    const first: VersionResponse = await api.version();
    expect(first.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(first.schema).toMatchObject({ version: 1, state: MIGRATIONS.length === 1 ? 'current' : 'migrations-pending' });
    // After an upgrade the next request shows the new state without a restart.
    await writtenBy(dir, '1.1.0');
    expect((await api.version()).schema).toMatchObject({ version: MIGRATIONS.length, state: 'current', lastOpenedBy: '1.1.0' });
    await app.close();
  });

  it('has no schema when no database is given', async () => {
    const app = await buildApp({ token: 't', webRoot: '/nonexistent-web-root' });
    const res = await app.inject({ url: '/api/v1/version', cookies: { prdash_token_80: 't' } });
    expect(res.json()).not.toHaveProperty('schema');
    await app.close();
  });
});
