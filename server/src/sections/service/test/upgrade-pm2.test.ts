import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { MIGRATIONS, openStorage, readDatabaseVersions, readWorkerHeartbeats } from '../../storage/index.js';
import { serviceInfoPath } from '../data-dir.js';
import { launcherEnv, prdashCli, scaled, serialPm2, until } from './pm2-helpers.js';

// ADR-0020: `prdash upgrade` and `prdash rollback`, through the real launcher and the real PM2, on a temp data dir.

const dirs: string[] = [];
const started: Record<string, string>[] = [];
afterAll(async () => {
  for (const env of started) await prdashCli(env, 'stop').catch(() => undefined);
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const fresh = (): { dataDir: string; env: Record<string, string> } => {
  const dataDir = mkdtempSync(join(tmpdir(), 'prdash-upgrade-'));
  dirs.push(dataDir);
  return { dataDir, env: launcherEnv(dataDir, { PRDASH_ENGINE: 'mock' }) };
};
type Failure = { stdout?: string; stderr?: string; code?: number };
const failure = (p: Promise<unknown>): Promise<Failure> => p.then(() => ({ code: 0 }), (e: Failure) => e);

serialPm2();

// Windows is best effort until PM2 signal handling is proven there (ADR-0020), so the tests that run the real PM2 skip on it.
describe.skipIf(process.platform === 'win32')('prdash upgrade and prdash rollback', () => {
  it('upgrades an older database with a backup, restarts on the new code, and rolls back to the backup', async () => {
    const { dataDir, env } = fresh();
    const dbPath = join(dataDir, 'review-queue.db');
    const old = await openStorage({ dataDir, migrations: MIGRATIONS.slice(0, 2), appVersion: '0.0.1', now: Date.now });
    old.db.close();

    const up = await prdashCli(env, 'upgrade', '--drain-timeout', '10');
    started.push(env);
    expect(up.stdout).toMatch(new RegExp(`needs upgrading to schema ${MIGRATIONS.length}`));
    expect(up.stdout).toMatch(new RegExp(`Upgraded the database from version 2 to ${MIGRATIONS.length}`));
    expect(up.stdout).toMatch(/prdash rollback --yes/);
    expect(readDatabaseVersions(dbPath)?.schema).toBe(MIGRATIONS.length);
    const backups = readdirSync(join(dataDir, 'backups'));
    expect(backups).toHaveLength(1);
    await until('the new worker', () => readWorkerHeartbeats(dbPath).at(-1));

    // A second upgrade with nothing to migrate still restarts both processes onto the code in this checkout.
    const before = JSON.parse(readFileSync(serviceInfoPath(dataDir), 'utf8')) as { pid: number };
    const again = await prdashCli(env, 'upgrade', '--drain-timeout', '10');
    expect(again.stdout).not.toMatch(/Upgraded the database/);
    const after = await until('the restarted service', () => {
      if (!existsSync(serviceInfoPath(dataDir))) return undefined;
      const info = JSON.parse(readFileSync(serviceInfoPath(dataDir), 'utf8')) as { pid: number };
      return info.pid !== before.pid ? info : undefined;
    });
    expect(after.pid).not.toBe(before.pid);

    // Rollback needs --yes, and says what it will do.
    const asked = await failure(prdashCli(env, 'rollback'));
    expect(asked.code).toBe(1);
    expect(asked.stderr).toMatch(/Add --yes to confirm/);
    expect(readDatabaseVersions(dbPath)?.schema).toBe(MIGRATIONS.length);

    const listed = await prdashCli(env, 'rollback', '--list');
    expect(listed.stdout).toContain(backups[0] as string);

    const back = await prdashCli(env, 'rollback', '--yes');
    expect(back.stdout).toMatch(/Restored the database from .*schema 2/);
    expect(back.stdout).toMatch(/Install version 0\.0\.1/);
    expect(readDatabaseVersions(dbPath)).toEqual({ schema: 2, appVersion: '0.0.1' });
    expect(existsSync(serviceInfoPath(dataDir))).toBe(false);
    expect(readdirSync(join(dataDir, 'backups')).some((f) => f.startsWith(`prdash-rolledback-${MIGRATIONS.length}-2-`))).toBe(true);
  }, scaled(120_000));

  it('refuses a database newer than this build, in start and in upgrade, before it stops or changes anything', async () => {
    const { dataDir, env } = fresh();
    const dbPath = join(dataDir, 'review-queue.db');
    const future = [...MIGRATIONS, { version: MIGRATIONS.length + 1, section: 'fixture', up: 'CREATE TABLE from_the_future (id INTEGER PRIMARY KEY);' }];
    const written = await openStorage({ dataDir, migrations: future, appVersion: '9.9.9', now: Date.now });
    written.db.close();

    for (const command of ['start', 'upgrade']) {
      const refused = await failure(prdashCli(env, command));
      expect(refused.code, command).toBe(1);
      expect(refused.stderr, command).toMatch(new RegExp(`schema version ${MIGRATIONS.length + 1} but this build only knows version ${MIGRATIONS.length}`));
      expect(refused.stderr, command).toContain('9.9.9');
      expect(refused.stderr, command).toMatch(/Nothing was changed/);
      expect(existsSync(serviceInfoPath(dataDir)), command).toBe(false);
      expect(readDatabaseVersions(dbPath)).toEqual({ schema: MIGRATIONS.length + 1, appVersion: '9.9.9' });
    }
    expect(existsSync(join(dataDir, 'backups')) ? readdirSync(join(dataDir, 'backups')) : []).toEqual([]);
    const version = await prdashCli(env, 'version');
    expect(version.stdout).toMatch(new RegExp(`schema ${MIGRATIONS.length + 1}.*newer than this build knows \\(${MIGRATIONS.length}\\).*9\\.9\\.9`, 's'));
  }, scaled(60_000));
});
