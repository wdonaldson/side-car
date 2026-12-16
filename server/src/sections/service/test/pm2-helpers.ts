import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { Principal } from '@prdash/contracts';
import {
  MIGRATIONS, createJobQueue, createSqliteJobStore, createSqliteLedgerStore, createSqliteSettingsStore, createUlids, openStorage, readPrincipalId,
  type Db, type JobQueueAdmin,
} from '../../storage/index.js';

/** Shared by the tests that run the real PM2 through the real launcher on a temp data dir. */
export const repo = fileURLToPath(new URL('../../../../../', import.meta.url));
const exec = promisify(execFile);

export const launcherEnv = (dataDir: string, extra: Record<string, string> = {}): Record<string, string> => {
  const env = { ...process.env, PRDASH_HOME: dataDir, PM2_HOME: join(dataDir, 'pm2'), PRDASH_PORT: '0', PRDASH_NO_OPEN: '1', FORCE_COLOR: '0', ...extra } as Record<string, string>;
  delete env['PRDASH_TOKEN'];
  return env;
};

export const prdashCli = (env: Record<string, string>, ...args: string[]): Promise<{ stdout: string; stderr: string }> =>
  exec(process.execPath, ['--import', 'tsx', join(repo, 'server/src/bin/prdash.ts'), ...args], { cwd: repo, env, timeout: 60_000 });

export const until = async <T>(what: string, probe: () => T | undefined | false | Promise<T | undefined | false>, ms = 30_000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await probe();
    if (v !== undefined && v !== false) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 150));
  }
};

export const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * A second connection to the running app's database, for enqueueing a job and reading the ledger from the test. The
 * worker honours the active-hours setting (US Eastern, weekdays, by default), so a test of the worker's behaviour that
 * must not depend on the day it runs on first sets Global active hours to every hour of every day, the way a user would.
 */
export async function openTestDb(dataDir: string): Promise<{ db: Db; queue: JobQueueAdmin; principal: Principal; ledger: ReturnType<typeof createSqliteLedgerStore> }> {
  const { db } = await openStorage({ dataDir, migrations: MIGRATIONS, appVersion: 'test', now: Date.now, migrate: false });
  const ulid = createUlids({ now: Date.now });
  const principalId = readPrincipalId(db);
  void createSqliteSettingsStore(db).put({
    id: ulid(), ownerId: principalId, scopeKey: 'global', layer: 'global', key: 'time.activeHours', itemId: '',
    value: { timeZone: 'UTC', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], start: '00:00', end: '24:00' }, updatedAt: Date.now(), updatedBy: principalId,
  });
  return {
    db,
    queue: createJobQueue({ store: createSqliteJobStore(db), now: Date.now, ulid }),
    principal: { id: readPrincipalId(db), kind: 'local' },
    ledger: createSqliteLedgerStore({ db, ulid, localDay: (at) => new Date(at).toISOString().slice(0, 10) }),
  };
}
