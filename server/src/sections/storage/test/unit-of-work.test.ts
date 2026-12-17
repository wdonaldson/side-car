import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ActivityRow, ActivityStore, LedgerTx, OverrideRow, SettingsStore, SourceRow, SourceStore, SyncCycleRow, SyncStateStore, Ulid } from '@prdash/contracts';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { Sync } from '../adapters/as-promise.js';
import { openMemoryStorage } from '../adapters/memory-storage.js';
import { REPOSITORIES, createUnitOfWork, registerStorageRepositories, type UnitOfWorkRegistry } from '../adapters/sqlite-unit-of-work.js';
import type { EventLogStore } from '../domain/event-log.js';
import type { JobRow, JobTx } from '../domain/job-store.js';
import { createSqliteSourceStore } from '../adapters/sqlite-source-store.js';
import { createSqliteSyncStateStore } from '../adapters/sqlite-sync-state-store.js';
import { createUlids } from '../domain/ulid.js';
import { MIGRATIONS } from '../migrations/index.js';

// F00 T074 (#271): the UnitOfWork of ADR-0010. Every repository that exists as a table is registered, and one unit that
// touches several sections' repositories commits as a whole or rolls back as a whole.

const T0 = Date.parse('2026-03-02T10:00:00Z');
const OWNER = '01HZZZZZZZZZZZZZZZZZZZZZZZ';
const ulids = createUlids({ now: () => T0 });
const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10);

const job = (id: string): JobRow => ({
  id: id as Ulid, kind: 'review.run', payloadVersion: 1, payload: '{}', dedupeKey: null, principalId: OWNER as Ulid, state: 'queued', reason: null,
  notBefore: T0, priority: 0, attempt: 0, interruptions: 0, maxAttempts: 3, leaseOwner: null, leaseExpiresAt: null, childPid: null, childStartedAt: null,
  correlation: '{}', createdAt: T0, updatedAt: T0,
});
const override: OverrideRow = { id: 'o1', ownerId: OWNER, scopeKey: 'global', layer: 'global', key: 'agent-runner.dailySpendMicros', itemId: '', value: 5, updatedAt: T0, updatedBy: OWNER };
const activity: ActivityRow = { id: 'a1', ownerId: OWNER, kind: 'system', at: T0, subject: null, summary: 'ran', why: null, actionId: null, runId: 'r1', costMicros: null, durationMs: null, correlation: '{}', data: '{}' };

function rig(): { db: Database.Database; uow: UnitOfWorkRegistry } {
  const db = openMemoryStorage();
  const uow = createUnitOfWork(db);
  registerStorageRepositories(uow, { now: () => T0, ulid: ulids, localDay: dayOf });
  return { db, uow };
}
const counts = (db: Database.Database): Record<string, number> =>
  Object.fromEntries(['job', 'cost_ledger', 'change_event', 'setting_override', 'activity_entry'].map((t) => [t, (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n]));

/** One write in each section's repository. */
const writeEverywhere = (tx: { repo<R>(name: string): R }): void => {
  tx.repo<JobTx>(REPOSITORIES.jobs).insert(job('01HZZZZZZZZZZZZZZZZZZZZZ01'));
  tx.repo<LedgerTx>(REPOSITORIES.ledger).append({ ownerId: OWNER, at: T0, runId: 'run-1', kind: 'reserve', micros: 100, scopeKeys: ['global'], prKey: 'contoso/web-app#1', billing: 'api-key', trigger: 'manual' });
  tx.repo<Sync<EventLogStore>>(REPOSITORIES.events).append([{ sourceId: 's1', eventKey: 'e1', kind: 'pr.opened', backfill: false, payload: {} }]);
  tx.repo<Sync<SettingsStore>>(REPOSITORIES.settings).put(override);
  tx.repo<Sync<ActivityStore>>(REPOSITORIES.activity).append(activity);
};

describe('the storage repositories in the unit of work', () => {
  it('registers the job queue, event log, ledger, settings, activity, closed PRs, the five sync repositories, the directory, the credentials, the criteria history and the Focus state, each under its own section', () => {
    expect(rig().uow.registered()).toEqual([
      { section: 'storage', name: 'jobs' }, { section: 'storage', name: 'event-log' }, { section: 'agent-runner', name: 'cost-ledger' },
      { section: 'settings', name: 'settings' }, { section: 'activity', name: 'activity' },
      { section: 'sync', name: 'sources' }, { section: 'sync', name: 'source-identities' }, { section: 'sync', name: 'sync-state' },
      { section: 'sync', name: 'pull-requests' }, { section: 'sync', name: 'involvement' }, { section: 'directory', name: 'directory' }, { section: 'credentials', name: 'credentials' },
      { section: 'criteria', name: 'criteria-history' }, { section: 'activity', name: 'closed-prs' }, { section: 'focus', name: 'focus-state' },
    ]);
  });

  it('commits one unit that writes to every section together, and the rows read back through the same handles', async () => {
    const { db, uow } = rig();
    const read = await uow.unitOfWork().run((tx) => {
      writeEverywhere(tx);
      return {
        job: tx.repo<JobTx>(REPOSITORIES.jobs).get('01HZZZZZZZZZZZZZZZZZZZZZ01' as Ulid)?.state,
        ledger: tx.repo<LedgerTx>(REPOSITORIES.ledger).entries().length,
        last: tx.repo<Sync<EventLogStore>>(REPOSITORIES.events).lastSeq(),
        overrides: tx.repo<Sync<SettingsStore>>(REPOSITORIES.settings).listAll(OWNER).length,
        entries: tx.repo<Sync<ActivityStore>>(REPOSITORIES.activity).query({ ownerId: OWNER, limit: 10 }).length,
      };
    });
    expect(read).toEqual({ job: 'queued', ledger: 1, last: 1, overrides: 1, entries: 1 });
    expect(counts(db)).toEqual({ job: 1, cost_ledger: 1, change_event: 1, setting_override: 1, activity_entry: 1 });
  });

  it.each([['run', 'run'], ['runImmediate', 'runImmediate']] as const)('%s: a throw after writes to every section leaves none of them behind', async (_n, method) => {
    const { db, uow } = rig();
    await expect(uow.unitOfWork()[method]((tx) => { writeEverywhere(tx); throw new Error('the last step failed'); })).rejects.toThrow('the last step failed');
    expect(counts(db)).toEqual({ job: 0, cost_ledger: 0, change_event: 0, setting_override: 0, activity_entry: 0 });
  });

  it('rolls back a unit whose last write is refused by the database, not only one that throws on its own', async () => {
    const { db, uow } = rig();
    await expect(uow.unitOfWork().run((tx) => { writeEverywhere(tx); tx.repo<Sync<ActivityStore>>(REPOSITORIES.activity).append(activity); })).rejects.toThrow(/already/);
    expect(counts(db).job).toBe(0);
    expect(counts(db).setting_override).toBe(0);
  });

  it('refuses a callback that returns a promise, and rolls the unit back rather than commit half of it', async () => {
    const { db, uow } = rig();
    const run = uow.unitOfWork().run as (fn: (tx: unknown) => unknown) => Promise<unknown>;
    await expect(run((tx) => { writeEverywhere(tx as never); return Promise.resolve(1); })).rejects.toThrow(/synchronous/);
    expect(counts(db).job).toBe(0);
  });

  it('joins an enclosing transaction on the connection as a savepoint: a failed inner unit goes, the outer one carries on', async () => {
    const { db, uow } = rig();
    let inner: Promise<unknown> = Promise.resolve();
    db.transaction(() => {
      db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('outer', '1');
      inner = uow.unitOfWork().run((tx) => { writeEverywhere(tx); throw new Error('inner'); });
      inner.catch(() => undefined);
    })();
    await expect(inner).rejects.toThrow('inner');
    expect((db.prepare("SELECT COUNT(*) AS n FROM meta WHERE key = 'outer'").get() as { n: number }).n).toBe(1);
    expect(counts(db).job).toBe(0);
  });

  it('runImmediate takes the write lock at once: another connection cannot start a write while the unit is open', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'prdash-uow-'));
    dirs.push(dir);
    const file = join(dir, 'uow.db');
    const db = new Database(file);
    db.pragma('journal_mode = WAL');
    for (const m of MIGRATIONS) db.exec(m.up);
    const uow = createUnitOfWork(db);
    registerStorageRepositories(uow, { now: () => T0, ulid: ulids, localDay: dayOf });
    const other = new Database(file);
    other.pragma('busy_timeout = 0');
    let refused = '';
    await uow.unitOfWork().runImmediate(() => {
      try { other.exec('BEGIN IMMEDIATE'); } catch (e) { refused = (e as { code?: string }).code ?? String(e); }
    });
    expect(refused).toBe('SQLITE_BUSY');
    other.exec('BEGIN IMMEDIATE; ROLLBACK'); // free again once the unit has ended
    other.close();
    db.close();
  });
});

describe('the sync repositories in the same unit', () => {
  const src: SourceRow = { id: 'gh:github.com', ownerId: OWNER, platform: 'github', baseUrl: 'https://github.com', edition: 'github.com', displayName: 'GitHub', addedAt: T0, lastDiscoveredAt: null, access: 'ok' };
  const cycle: SyncCycleRow = { id: 'c1', sourceId: src.id, startedAt: T0, finishedAt: null, state: 'running', partialReason: null, resumeAt: null, prsChanged: 0, events: 0, apiCalls: 0, rateRemaining: null, trigger: 'scheduled', correlationId: 'x' };
  const syncWrites = (tx: { repo<R>(name: string): R }): void => {
    tx.repo<Sync<SourceStore>>(REPOSITORIES.sources).put(src);
    tx.repo<Sync<SyncStateStore>>(REPOSITORIES.syncState).startCycle(cycle);
  };

  it('commit with a job, an event and a ledger row, so one unit is a whole sync step', async () => {
    const { db, uow } = rig();
    await uow.unitOfWork().run((tx) => { writeEverywhere(tx); syncWrites(tx); });
    expect(await createSqliteSyncStateStore({ db }).cycle('c1')).toMatchObject({ id: 'c1', sourceId: src.id });
    expect(counts(db)).toMatchObject({ job: 1, change_event: 1, cost_ledger: 1 });
  });

  it('roll back with them: a failure after the cycle row leaves no source, no cycle and no job', async () => {
    const { db, uow } = rig();
    await expect(uow.unitOfWork().run((tx) => { syncWrites(tx); writeEverywhere(tx); throw new Error('late'); })).rejects.toThrow('late');
    expect(await createSqliteSourceStore({ db }).get(src.id)).toBeUndefined();
    expect(await createSqliteSyncStateStore({ db }).cycle('c1')).toBeUndefined();
    expect(counts(db).job).toBe(0);
  });
});

describe('a section reaches only its own repositories', () => {
  it('lets settings use its repository and refuses the Activity log’s, naming both sections', async () => {
    const { uow } = rig();
    const settings = uow.forSection('settings');
    await settings.run((tx) => tx.repo<Sync<SettingsStore>>(REPOSITORIES.settings).put(override));
    await expect(settings.run((tx) => tx.repo(REPOSITORIES.activity))).rejects.toThrow('belongs to the activity section; the settings section cannot reach it');
  });

  it('names what is registered when a repository is not, and refuses a second registration of a name', async () => {
    const { uow } = rig();
    await expect(uow.unitOfWork().run((tx) => tx.repo('graph-cache'))).rejects.toThrow(/No repository "graph-cache" is registered. Registered: jobs, event-log, cost-ledger, settings, activity, sources/);
    expect(() => uow.register('sync', 'jobs', () => ({}))).toThrow('already registered by the storage section');
  });

  it('builds a repository once, on first use, and hands the same one to every unit', async () => {
    const { uow } = rig();
    let built = 0;
    uow.register('sync', 'graph-cache', () => ({ n: ++built }));
    const first = await uow.forSection('sync').run((tx) => tx.repo('graph-cache'));
    const second = await uow.unitOfWork().run((tx) => tx.repo('graph-cache'));
    expect([built, first === second]).toEqual([1, true]);
  });
});

describe('the stores keep their async face over the same synchronous core', () => {
  it('writes through the async port are visible to a unit, and the reverse', async () => {
    const { db, uow } = rig();
    const { createSqliteActivityStore } = await import('../adapters/sqlite-activity-store.js');
    const asyncStore = createSqliteActivityStore(db);
    await asyncStore.append(activity);
    const seen = await uow.unitOfWork().run((tx) => tx.repo<Sync<ActivityStore>>(REPOSITORIES.activity).query({ ownerId: OWNER, limit: 5 }).length);
    expect(seen).toBe(1);
    expect(await asyncStore.append({ ...activity } as ActivityRow).then(() => 'ok', (e: Error) => e.message)).toMatch(/already/);
  });
});

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});
