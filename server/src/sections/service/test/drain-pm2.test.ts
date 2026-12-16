import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Principal, Ulid } from '@prdash/contracts';
import { afterAll, describe, expect, it } from 'vitest';
import { MIGRATIONS, createHeartbeatWriter, createJobQueue, createSqliteJobStore, createUlids, openStorage, pendingMigrations, readWorkerHeartbeats } from '../../storage/index.js';
import { launcherEnv, prdashCli, scaled, serialPm2, until } from './pm2-helpers.js';

// ADR-0009: `prdash start` on a database that needs upgrading first asks the running worker to drain, waits for its running
// reviews (with a limit and a plain message), and only then backs up and migrates. The real launcher and the real PM2,
// on a temp data dir; the "running worker" is a heartbeat row of this process and a job it holds, so nothing is guessed at.

const dataDir = mkdtempSync(join(tmpdir(), 'prdash-drain-'));
const env = launcherEnv(dataDir, { PRDASH_ENGINE: 'mock' });
const dbPath = join(dataDir, 'review-queue.db');
const who: Principal = { id: '01HZZZZZZZZZZZZZZZZZZZZZZZ' as Ulid, kind: 'local' };
let started = false;

afterAll(async () => {
  if (started) await prdashCli(env, 'stop').catch(() => undefined);
  rmSync(dataDir, { recursive: true, force: true });
});

serialPm2();

// Windows is best effort until PM2 signal handling is proven there (ADR-0020), so the tests that run the real PM2 skip on it.
describe.skipIf(process.platform === 'win32')('prdash start drains the worker before it migrates', () => {
  it('leaves the database alone, and the worker leasing again, when a review does not finish in time; migrates once it has', async () => {
    // A database one release behind, a worker that is running (fresh heartbeat, a live pid) and a review it is part-way through.
    const old = await openStorage({ dataDir, migrations: MIGRATIONS.slice(0, 2), appVersion: '0.0.1', now: Date.now });
    createHeartbeatWriter(old.db, Date.now).register('01HAAAAAAAAAAAAAAAAAAAAAAA' as Ulid, process.pid, '0.0.1');
    const queue = createJobQueue({ store: createSqliteJobStore(old.db), now: Date.now, ulid: createUlids({ now: Date.now }) });
    await queue.enqueue('review.run', 1, {}, who);
    const lease = await queue.lease(['review.run'], 'old-worker', 600_000);
    expect(pendingMigrations(dbPath, MIGRATIONS)).toBe(MIGRATIONS.length - 2);

    const failed = await prdashCli(env, 'start', '--drain-timeout', '1').then(() => null, (e: { stdout?: string; stderr?: string; code?: number }) => e);
    expect(failed?.code).toBe(1);
    expect(failed?.stdout).toMatch(/asking the background worker to finish/i);
    expect(failed?.stdout).toMatch(/1 review is still running/);
    expect(failed?.stderr).toMatch(/still running after 1 s, so the database was not upgraded and nothing was changed/);
    expect(failed?.stderr).toMatch(/--drain-timeout 600/);
    expect(pendingMigrations(dbPath, MIGRATIONS)).toBe(MIGRATIONS.length - 2);
    expect(readWorkerHeartbeats(dbPath)[0]?.draining).toBe(false);

    // The review finishes; the next start upgrades the database, then starts the new worker, which is not draining.
    await lease?.complete();
    old.db.close();
    const ok = await prdashCli(env, 'start', '--drain-timeout', '10');
    started = true;
    expect(ok.stdout).toMatch(new RegExp(`Upgraded the database from version 2 to ${MIGRATIONS.length}`));
    expect(pendingMigrations(dbPath, MIGRATIONS)).toBe(0);
    const beat = await until('the new worker', () => {
      const b = readWorkerHeartbeats(dbPath).at(-1);
      return b !== undefined && b.pid !== process.pid ? b : undefined;
    });
    expect(beat.draining).toBe(false);
  }, scaled(120_000));
});
