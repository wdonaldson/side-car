import { existsSync, mkdirSync, mkdtempSync, rmSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REVIEW_ENGINE_CONTRACT_VERSION, type CostEstimate, type Principal, type ReviewEngine, type Ulid } from '@prdash/contracts';
import { createLoggerFactory, createRegistry, memoryDestination } from '@prdash/core';
import { createMockEngine } from '@prdash/mock-engine';
import { afterEach, describe, expect, it } from 'vitest';
import { createRegistrations } from '../src/registrations.js';
import { createGithubConnector } from '../src/sections/connectors/index.js';
import { ACTIVITY_RETENTION_KEY, HISTORY_RETENTION_KEY, createActivity } from '../src/sections/activity/index.js';
import { CAP_SETTING_KEYS, BREAKER_FAILURES_KEY } from '../src/sections/agent-runner/index.js';
import { createSettings, createKeyScopeTree, GLOBAL, TIME_KEYS } from '../src/sections/settings/index.js';
import { SYNC_KEYS } from '../src/sections/sync/index.js';
import { startWorker, type WorkerHandle } from '../src/sections/service/process.js';
import { MIGRATIONS, createSqliteActivityStore, createSqliteClosedPrStore, createSqliteEventLog, createSqliteSettingsStore, createSqliteSourceStore, createSqliteSyncStateStore, createUlids, openStorage, readPrincipalId, type Db } from '../src/sections/storage/index.js';
import { createFakeEnvironment } from '../src/sections/service/environment.js';
import { SERVICE_KEYS } from '../src/sections/service/settings.js';
import { workerCompose } from '../src/worker-handlers.js';

// The worker's composition root (#159, #179): the real settings resolver and active-hours gate, the SQLite Activity store,
// the daily Activity prune, the caps read from settings and the breaker, all on the worker's own database connection.

const USD = 1_000_000;
const DAY = 86_400_000;
const WED_10_ET = Date.parse('2026-03-04T15:00:00Z'); // 10:00 US Eastern
const SAT_10_ET = Date.parse('2026-03-07T15:00:00Z');
const estimate: CostEstimate = { p50Micros: 0.1 * USD, p90Micros: 0.2 * USD, turnsP90: 5, wallMsP90: 60_000, basis: 'heuristic', sampleSize: 0, billing: 'api-key' };
const payload = (over: object = {}) => ({ source: 'gh:github.com', repo: 'acme/api', number: 101, trigger: 'unattended', engineId: 'mock', model: 'mock-model', estimate, ...over });

const dirs: string[] = [];
const workers: WorkerHandle[] = [];
afterEach(async () => {
  while (workers.length > 0) await workers.pop()?.stop({ graceMs: 0 });
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

const scenario = {
  engine: {
    model: 'mock-model', stepMs: 0, rates: { inMicrosPerMTok: 3_000_000, outMicrosPerMTok: 15_000_000 },
    scripts: [
      { repo: 'acme/api', number: 101, turns: 4, tokensPerTurn: { in: 10_000, out: 500 }, findings: [{ path: 'a.ts', line: 1, severity: 'info', title: 't', body: 'b' }] },
      { repo: 'acme/api', number: 103, failure: 'transient-error', turns: 1 },
    ],
  },
};

async function rig(start: number, environment = createFakeEnvironment()) {
  const dir = mkdtempSync(join(tmpdir(), 'prdash-compose-'));
  dirs.push(dir);
  const clock = { now: start };
  const migrated = await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => clock.now });
  const owner = readPrincipalId(migrated.db);
  migrated.db.close();
  const { settingKeys } = await createRegistrations({});
  const engines = createRegistry<ReviewEngine>({ contract: 'review-engine', hostVersion: REVIEW_ENGINE_CONTRACT_VERSION });
  engines.register(createMockEngine({ scenario, stepMs: 0 }));
  const dest = memoryDestination();
  let db!: Db;
  const compose = workerCompose({ engines, settingKeys, connectors: { list: () => [createGithubConnector()] }, now: () => clock.now, environment });
  let parts!: ReturnType<typeof compose>;
  const worker = await startWorker({
    dataDir: dir, appVersion: '0.0.1', now: () => clock.now, logs: createLoggerFactory({ destination: dest }),
    schedule: () => () => undefined, processes: { alive: (pid) => pid === process.pid, startedAt: () => undefined, killGroup: () => undefined },
    compose: (ctx) => { db = ctx.db; parts = compose(ctx); return parts; },
  });
  workers.push(worker);
  const principal: Principal = { id: owner as Ulid, kind: 'local' };
  // The same settings the worker reads, written from the outside the way the service will.
  const settings = createSettings({
    registry: settingKeys, store: createSqliteSettingsStore(db), tree: createKeyScopeTree(),
    clock: { now: () => clock.now, localDay: () => '' }, ids: { ulid: createUlids({ now: () => clock.now }) },
  });
  const activity = createActivity({ store: createSqliteActivityStore(db), clock: { now: () => clock.now, localDay: () => '' }, ids: { ulid: createUlids({ now: () => clock.now }) } });
  const enqueue = (over: object = {}) => worker.queue.enqueue('review.run', 1, payload(over), principal);
  // A pass leases up to the concurrency (1): a few passes let every due job, housekeeping and the sync reconcile included, run.
  const settle = async (): Promise<void> => { for (let i = 0; i < 10; i++) { await worker.poll(); await worker.idle(); } };
  const entries = () => activity.query.list(principal, { limit: 50 });
  return { environment, parts, dir, db, clock, worker, principal, settings, enqueue, settle, entries, dest };
}

describe('the real gate: active hours from settings (#152)', () => {
  it('holds an unattended review on a Saturday, with the reason, and runs it on a Wednesday morning', async () => {
    const r = await rig(SAT_10_ET);
    const job = await r.enqueue();
    await r.settle();
    expect(await r.worker.queue.get(job.id)).toMatchObject({ state: 'deferred', reason: 'outside active hours' });
    r.clock.now = Date.parse('2026-03-09T10:00:00Z'); // Monday 06:00 EDT
    await r.settle();
    await r.settle(); // the day's housekeeping took the one slot on the first pass
    expect((await r.worker.queue.get(job.id))?.state).toBe('succeeded');
  });

  it('reads a change to the setting at the next pass, and never gates a click', async () => {
    const r = await rig(SAT_10_ET);
    const manual = await r.enqueue({ trigger: 'manual', number: 101 });
    await r.settle();
    expect((await r.worker.queue.get(manual.id))?.state).toBe('succeeded');

    const auto = await r.enqueue({ number: 101 });
    await r.settle();
    expect((await r.worker.queue.get(auto.id))?.state).toBe('deferred');
    await r.settings.set(TIME_KEYS.activeHours, GLOBAL, { timeZone: 'America/New_York', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], start: '00:00', end: '24:00' }, r.principal);
    const later = await r.enqueue({ number: 101 });
    await r.settle();
    expect((await r.worker.queue.get(later.id))?.state).toBe('succeeded'); // read at this pass, no restart
    expect((await r.worker.queue.get(auto.id))?.state).toBe('deferred'); // the first still waits for the window it was told
  });
});

describe('the Activity entries of the worker go to SQLite', () => {
  it('records pause and resume, and the entries are there for the Activity view', async () => {
    const r = await rig(WED_10_ET);
    const { setPaused } = await import('../src/sections/service/pause.js');
    setPaused(r.dir, true);
    await r.settle();
    setPaused(r.dir, false);
    await r.settle();
    await new Promise((res) => setTimeout(res, 10));
    expect((await r.entries()).map((e) => [e.data.kind, 'event' in e.data ? e.data.event : ''])).toEqual([['system', 'resumed'], ['system', 'paused']]);
  });
});

describe('the caps come from settings', () => {
  it('defers a run that a cap in settings does not allow, with the ledger’s reason, and runs it once the cap is raised', async () => {
    const r = await rig(WED_10_ET);
    await r.settings.set(CAP_SETTING_KEYS.runsPerDay, GLOBAL, 0, r.principal);
    const job = await r.enqueue();
    await r.settle();
    expect(await r.worker.queue.get(job.id)).toMatchObject({ state: 'deferred', reason: expect.stringMatching(/daily run cap/i) });
    await r.settings.set(CAP_SETTING_KEYS.runsPerDay, GLOBAL, 20, r.principal);
    r.clock.now += DAY;
    await r.settle();
    expect((await r.worker.queue.get(job.id))?.state).toBe('succeeded');
  });

  it('applies a repo’s own tighter cap to that repo only', async () => {
    const r = await rig(WED_10_ET);
    await r.settings.set(CAP_SETTING_KEYS.runsPerDay, { level: 'repo', key: 'gh:github.com/acme/api' }, 0, r.principal);
    const tight = await r.enqueue();
    const other = await r.enqueue({ repo: 'acme/web', number: 7 });
    await r.settle();
    expect((await r.worker.queue.get(tight.id))?.state).toBe('deferred');
    expect((await r.worker.queue.get(other.id))?.state).not.toBe('deferred');
  });
});

describe('the breaker writes its reason to Activity', () => {
  it('stops auto-review after N failures in a row (N from settings), records breaker-tripped, and lets a click through', async () => {
    const r = await rig(WED_10_ET);
    await r.settings.set(BREAKER_FAILURES_KEY, GLOBAL, 2, r.principal);
    const fail = await r.enqueue({ number: 103 });
    await r.settle();
    r.clock.now += 120_000;
    await r.settle(); // the retry fails: two in a row
    await new Promise((res) => setTimeout(res, 10));
    const tripped = (await r.entries()).filter((e) => e.data.kind === 'system' && e.data.event === 'breaker-tripped');
    expect(tripped).toHaveLength(1);
    expect(tripped[0]?.data).toMatchObject({ detail: 'Auto-review stopped: 2 runs failed in a row' });
    expect(tripped[0]?.summary).toContain('2 runs failed in a row');

    const next = await r.enqueue({ number: 101 });
    await r.settle();
    expect(await r.worker.queue.get(next.id)).toMatchObject({ state: 'deferred', reason: expect.stringMatching(/auto-review is stopped/i) });
    const click = await r.enqueue({ number: 101, trigger: 'manual' });
    await r.settle();
    expect((await r.worker.queue.get(click.id))?.state).toBe('succeeded');
    void fail;
  });
});

describe('the daily Activity prune (AC-F13-4.4)', () => {
  it('is one recurring job that survives while paused, removes entries past the retention setting, keeps posts for a year, and re-arms itself', async () => {
    const r = await rig(WED_10_ET);
    const [job] = await r.worker.queue.list({ kind: 'activity.prune' });
    expect(job).toMatchObject({ state: 'queued', notBefore: WED_10_ET + DAY });

    await r.settings.set(ACTIVITY_RETENTION_KEY, GLOBAL, 90, r.principal); // the default is 180 days
    const store = createSqliteActivityStore(r.db);
    const row = (id: string, kind: 'sync' | 'post', ageDays: number) => ({ id, ownerId: r.principal.id as string, kind, at: WED_10_ET - ageDays * DAY, subject: null, summary: id, why: null, actionId: null, runId: null, costMicros: null, durationMs: null, correlation: '{}', data: '{}' });
    for (const x of [row('old-sync', 'sync', 120), row('new-sync', 'sync', 10), row('old-post', 'post', 200), row('ancient-post', 'post', 400)]) await store.append(x);

    const { setPaused } = await import('../src/sections/service/pause.js');
    setPaused(r.dir, true);
    r.clock.now = WED_10_ET + DAY;
    await r.settle();
    const left = (await store.query({ ownerId: r.principal.id, limit: 50 })).map((e) => e.id);
    expect(left.filter((id) => !/^[0-9A-Z]{26}$/.test(id)).sort()).toEqual(['new-sync', 'old-post']); // and the pause entry the test itself caused
    expect(await r.worker.queue.get(job?.id as Ulid)).toMatchObject({ state: 'deferred', notBefore: WED_10_ET + 2 * DAY });
    expect((await r.worker.queue.list({ kind: 'activity.prune' }))).toHaveLength(1);
  });
});

describe('the daily History prune (F02 T026, AC-F02-7.3)', () => {
  it('is one recurring job that survives while paused, removes closed PRs past the retention setting (180 days by default), writes one Activity entry per run, and re-arms itself', async () => {
    const r = await rig(WED_10_ET);
    const [job] = await r.worker.queue.list({ kind: 'history.prune' });
    expect(job).toMatchObject({ state: 'queued', notBefore: WED_10_ET + DAY });

    await r.settings.set(HISTORY_RETENTION_KEY, GLOBAL, 90, r.principal); // the default is 180 days
    const closed = createSqliteClosedPrStore(r.db);
    const owner = r.principal.id as string;
    const pr = (prKey: string, ageDays: number) => ({
      ownerId: owner, prKey, platform: 'github' as const, repo: 'acme/api', number: 1, title: prKey, author: 'Riley Quinn', finalState: 'merged' as const,
      closedAt: WED_10_ET - ageDays * DAY, url: 'https://github.com/acme/api/pull/1', fetchedAt: WED_10_ET - ageDays * DAY,
      snapshot: { comments: [], votes: [], ai: { state: 'not-run' as const }, findings: [] },
    });
    for (const x of [pr('old', 120), pr('older', 400), pr('new', 10)]) await closed.put(x);

    const { setPaused } = await import('../src/sections/service/pause.js');
    setPaused(r.dir, true);
    r.clock.now = WED_10_ET + DAY;
    await r.settle();
    expect((await closed.list(owner)).map((x) => x.prKey)).toEqual(['new']);
    const entries = await createSqliteActivityStore(r.db).query({ ownerId: owner, kinds: ['system'], limit: 50 });
    const pruned = entries.filter((e) => e.data.includes('history-pruned'));
    expect(pruned).toHaveLength(1);
    expect(pruned[0]?.summary).toMatch(/removed 2 closed PRs closed more than 90 days ago/);
    expect(await r.worker.queue.get(job?.id as Ulid)).toMatchObject({ state: 'deferred', notBefore: WED_10_ET + 2 * DAY });
    expect(await r.worker.queue.list({ kind: 'history.prune' })).toHaveLength(1);
  });
});

describe('the search index job (F02 T016, AC-F02-4.1)', () => {
  it('is one recurring job that runs while paused, builds the index from the cache the first time, and re-arms itself', async () => {
    const r = await rig(WED_10_ET);
    const [job] = await r.worker.queue.list({ kind: 'search.index' });
    expect(job).toMatchObject({ state: 'queued', notBefore: WED_10_ET + 30_000 });
    r.db.exec("INSERT INTO search_doc (pr_key, title) VALUES ('stale', 'ghost')"); // the first run starts from the cache, so this goes
    const { setPaused } = await import('../src/sections/service/pause.js');
    setPaused(r.dir, true);
    r.clock.now = WED_10_ET + 60_000;
    await r.settle();
    expect((r.db.prepare('SELECT count(*) AS n FROM search_doc').get() as { n: number }).n).toBe(0);
    expect(await r.worker.queue.get(job?.id as Ulid)).toMatchObject({ state: 'deferred' });
    expect(await r.worker.queue.list({ kind: 'search.index' })).toHaveLength(1);
  });
});

describe('the daily change-event prune (ADR-0011, F01 T005)', () => {
  it('is one recurring job that survives while paused, removes events past 90 days, keeps the rest, and re-arms itself', async () => {
    const r = await rig(WED_10_ET);
    const [job] = await r.worker.queue.list({ kind: 'events.prune' });
    expect(job).toMatchObject({ state: 'queued', notBefore: WED_10_ET + DAY });

    let at = WED_10_ET - 120 * DAY;
    const log = createSqliteEventLog({ db: r.db, now: () => at, ulid: createUlids({ now: () => at }) });
    await log.append([{ sourceId: 's', eventKey: 'old', kind: 'pr.updated', backfill: false, payload: {} }]);
    at = WED_10_ET - 10 * DAY;
    await log.append([{ sourceId: 's', eventKey: 'recent', kind: 'pr.updated', backfill: false, payload: {} }]);

    const { setPaused } = await import('../src/sections/service/pause.js');
    setPaused(r.dir, true);
    r.clock.now = WED_10_ET + DAY;
    await r.settle();
    expect((await log.readAfter(0, 10)).map((e) => e.eventKey)).toEqual(['recent']);
    expect(await r.worker.queue.get(job?.id as Ulid)).toMatchObject({ state: 'deferred', notBefore: WED_10_ET + 2 * DAY });
    expect(await r.worker.queue.list({ kind: 'events.prune' })).toHaveLength(1);
  });
});

describe('the change-event prune reads sync.eventRetentionDays (F01 T006)', () => {
  it('keeps events for as many days as the setting says, read at each run', async () => {
    const r = await rig(WED_10_ET);
    let at = WED_10_ET - 45 * DAY;
    const log = createSqliteEventLog({ db: r.db, now: () => at, ulid: createUlids({ now: () => at }) });
    await log.append([{ sourceId: 's', eventKey: 'forty-five', kind: 'pr.updated', backfill: false, payload: {} }]);
    at = WED_10_ET - 10 * DAY;
    await log.append([{ sourceId: 's', eventKey: 'ten', kind: 'pr.updated', backfill: false, payload: {} }]);

    await r.settings.set(SYNC_KEYS.eventRetentionDays, GLOBAL, 30, r.principal);
    r.clock.now = WED_10_ET + DAY;
    await r.settle();
    expect((await log.readAfter(0, 10)).map((e) => e.eventKey)).toEqual(['ten']);
  });
});

describe('battery and metered networks come from settings', () => {
  it('holds an unattended review on battery by default, and runs it when the user allows work on battery', async () => {
    const r = await rig(WED_10_ET);
    r.environment.setPower({ detected: true, onBattery: true, percent: 70 });
    const job = await r.enqueue();
    await r.settle();
    expect((await r.worker.queue.get(job.id))?.state).toBe('queued');
    expect((await r.entries()).some((e) => e.data.kind === 'system' && e.data.event === 'paused' && e.data.detail.includes('battery'))).toBe(true);
    await r.settings.set(SERVICE_KEYS.pauseOnBattery, GLOBAL, false, r.principal);
    r.clock.now += 31_000; // the machine is asked again after thirty seconds
    await r.settle();
    expect((await r.worker.queue.get(job.id))?.state).toBe('succeeded');
  });

  it('treats the network as metered when the user says so, where the system cannot', async () => {
    const r = await rig(WED_10_ET);
    await r.settings.set(SERVICE_KEYS.treatNetworkAsMetered, GLOBAL, true, r.principal);
    const job = await r.enqueue();
    await r.settle();
    expect((await r.worker.queue.get(job.id))?.state).toBe('queued');
  });

  it('gives engine processes the nice level from settings (10 by default)', async () => {
    const r = await rig(WED_10_ET);
    await r.settle();
    expect(r.parts.niceLevel?.()).toBe(10);
    await r.settings.set(SERVICE_KEYS.engineNice, GLOBAL, 5, r.principal);
    r.clock.now += 31_000;
    await r.settle();
    expect(r.parts.niceLevel?.()).toBe(5);
  });
});

describe('the disk quota for worktrees and logs', () => {
  const MB = 1024 * 1024;
  function sparse(root: string, name: string, mb: number, ageHours: number): void {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'big.bin'), '');
    truncateSync(join(dir, 'big.bin'), mb * MB); // apparent size only: no disk is used
    const t = (WED_10_ET - ageHours * 3_600_000) / 1000;
    utimesSync(dir, t, t);
  }

  it('is a recurring job that trims the oldest idle worktrees, says so in Activity, and leaves the rest', async () => {
    const r = await rig(WED_10_ET);
    expect((await r.worker.queue.list({ kind: 'service.quota' }))[0]).toMatchObject({ state: 'queued', notBefore: WED_10_ET + 3_600_000 });
    const root = join(r.dir, 'worktrees');
    sparse(root, 'wt-old', 80, 48);
    sparse(root, 'wt-new', 80, 5);
    await r.settings.set(SERVICE_KEYS.worktreeQuotaBytes, GLOBAL, 100 * MB, r.principal);
    r.clock.now += 3_600_000;
    await r.settle();
    expect(existsSync(join(root, 'wt-old'))).toBe(false);
    expect(existsSync(join(root, 'wt-new'))).toBe(true);
    const entry = (await r.entries()).find((e) => e.data.kind === 'system' && e.data.event === 'quota-trimmed');
    expect(entry?.summary).toContain('Worktrees were over their 100 MB limit (160 MB): removed 1 oldest idle item, freeing 80 MB. Now 80 MB.');
  });

  it('says once when it is over and cannot remove anything, and not again every hour', async () => {
    const r = await rig(WED_10_ET);
    const root = join(r.dir, 'worktrees');
    sparse(root, 'wt-a', 150, -3); // both touched within the hour before the job runs: nothing may go yet
    sparse(root, 'wt-b', 150, -2);
    await r.settings.set(SERVICE_KEYS.worktreeQuotaBytes, GLOBAL, 100 * MB, r.principal);
    r.clock.now += 3_600_000;
    await r.settle();
    r.clock.now += 3_600_000;
    await r.settle();
    const trims = (await r.entries()).filter((e) => e.data.kind === 'system' && e.data.event === 'quota-trimmed');
    expect(trims).toHaveLength(1);
    expect(trims[0]?.summary).toContain('Worktrees are over their 100 MB limit (300 MB) and nothing more can be removed yet: 2 items are in use or too new. Raise the limit in Settings or free space.');
    expect(existsSync(join(root, 'wt-a'))).toBe(true);
  });
});

describe('housekeeping by age: logs 7 days, run folders 30 days or 500 MB (ADR-0009)', () => {
  const MB = 1024 * 1024;
  const at = (hoursAgo: number): number => (WED_10_ET - hoursAgo * 3_600_000) / 1000;
  function aged(path: string, mb: number, hoursAgo: number): void {
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'big.bin'), '');
    truncateSync(join(path, 'big.bin'), mb * MB); // apparent size only: no disk is used
    utimesSync(path, at(hoursAgo), at(hoursAgo));
  }
  function logFile(dir: string, name: string, hoursAgo: number): string {
    mkdirSync(dir, { recursive: true });
    const p = join(dir, name);
    writeFileSync(p, 'x');
    utimesSync(p, at(hoursAgo), at(hoursAgo));
    return p;
  }
  const trims = async (r: Awaited<ReturnType<typeof rig>>): Promise<string[]> =>
    (await r.entries()).filter((e) => e.data.kind === 'system' && e.data.event === 'quota-trimmed').map((e) => e.summary);

  it('removes logs older than the keep-days setting, keeps the newest of each process, and does not fill Activity with it', async () => {
    const r = await rig(WED_10_ET);
    const logs = join(r.dir, 'logs');
    const old = logFile(logs, 'prdash-worker.2026-02-20.1.log', 14 * 24);
    const older = logFile(logs, 'prdash-service.2026-02-01.1.log', 30 * 24);
    const recent = logFile(logs, 'prdash-worker.2026-03-03.1.log', 20);
    r.clock.now += 3_600_000;
    await r.settle();
    expect(existsSync(old)).toBe(false);
    expect(existsSync(recent)).toBe(true);
    expect(existsSync(older)).toBe(true); // the only log of the service, however old
    expect(await trims(r)).toEqual([]);
    // The setting is read each time: a longer keep brings nothing back, a shorter one trims more.
    const mid = logFile(logs, 'prdash-worker.2026-03-01.1.log', 3 * 24);
    await r.settings.set(SERVICE_KEYS.logsKeepDays, GLOBAL, 1, r.principal);
    r.clock.now += 3_600_000;
    await r.settle();
    expect(existsSync(mid)).toBe(false);
    expect(existsSync(recent)).toBe(true);
  });

  it('removes run folders older than 30 days, says so in Activity, and keeps the rest', async () => {
    const r = await rig(WED_10_ET);
    const runs = join(r.dir, 'runs');
    aged(join(runs, '2026-01-20', '01HOLDRUN'), 50, 44 * 24);
    aged(join(runs, '2026-02-25', '01HRECENT'), 50, 7 * 24);
    r.clock.now += 3_600_000;
    await r.settle();
    expect(existsSync(join(runs, '2026-01-20'))).toBe(false);
    expect(existsSync(join(runs, '2026-02-25', '01HRECENT'))).toBe(true);
    expect(await trims(r)).toEqual(['quota-trimmed: Run folders older than 30 days were removed: 1 item, freeing 50 MB.']);
  });

  it('keeps run folders as long as the setting says', async () => {
    const r = await rig(WED_10_ET);
    aged(join(r.dir, 'runs', '2026-01-20', '01HOLDRUN'), 10, 44 * 24);
    await r.settings.set(SERVICE_KEYS.runsKeepDays, GLOBAL, 90, r.principal);
    r.clock.now += 3_600_000;
    await r.settle();
    expect(existsSync(join(r.dir, 'runs', '2026-01-20', '01HOLDRUN'))).toBe(true);
    expect(await trims(r)).toEqual([]);
  });

  it('trims run folders to 500 MB oldest first, and says so', async () => {
    const r = await rig(WED_10_ET);
    const runs = join(r.dir, 'runs');
    aged(join(runs, '2026-02-20', '01HA'), 300, 12 * 24);
    aged(join(runs, '2026-02-26', '01HB'), 300, 6 * 24);
    aged(join(runs, '2026-03-02', '01HC'), 50, 2 * 24);
    r.clock.now += 3_600_000;
    await r.settle();
    expect(existsSync(join(runs, '2026-02-20'))).toBe(false);
    expect(existsSync(join(runs, '2026-02-26', '01HB'))).toBe(true);
    expect(await trims(r)).toEqual(['quota-trimmed: Run folders were over their 500 MB limit (650 MB): removed 1 oldest idle item, freeing 300 MB. Now 350 MB.']);
  });
});

describe('sync: one poll job per source (F01 T017)', () => {
  const source = (id: string, ownerId: string) => ({ id, ownerId, platform: 'github' as const, baseUrl: 'https://github.com', edition: 'github.com', displayName: id, addedAt: WED_10_ET, lastDiscoveredAt: WED_10_ET, access: 'ok' as const });

  it('makes sure each source has its one poll row, even one added after the worker started, and never a second', async () => {
    const r = await rig(WED_10_ET);
    const sources = createSqliteSourceStore({ db: r.db });
    await sources.put(source('gh:github.com', r.principal.id));
    r.clock.now += 61_000;
    await r.settle();
    await sources.put(source('gh:ghe.contoso.test', r.principal.id));
    r.clock.now += 61_000;
    await r.settle();
    const rows = await r.worker.queue.list({ kind: 'sync.poll' });
    expect(rows.map((j) => (j.payload as { sourceId: string }).sourceId).sort()).toEqual(['gh:ghe.contoso.test', 'gh:github.com']);
  });

  it('waits for a credential while none is set up: the poll asks the platform nothing and records no cycle', async () => {
    const r = await rig(WED_10_ET);
    await createSqliteSourceStore({ db: r.db }).put(source('gh:github.com', r.principal.id));
    r.clock.now += 61_000;
    await r.settle();
    r.clock.now += 40_000; // past the first poll's spread
    await r.settle();
    const [row] = await r.worker.queue.list({ kind: 'sync.poll' });
    expect(row).toMatchObject({ state: 'waiting', reason: expect.stringMatching(/credential/i) });
    expect(await createSqliteSyncStateStore({ db: r.db }).latestCycle('gh:github.com')).toBeUndefined();
  });

  it('is held to active hours: a Saturday poll waits for the window, and a manual one does not', async () => {
    const r = await rig(SAT_10_ET);
    await createSqliteSourceStore({ db: r.db }).put(source('gh:github.com', r.principal.id));
    r.clock.now += 61_000;
    await r.settle();
    r.clock.now += 40_000;
    await r.settle();
    const [row] = await r.worker.queue.list({ kind: 'sync.poll' });
    expect(row).toMatchObject({ state: 'deferred', reason: 'outside active hours' });
    const manual = await r.worker.queue.enqueue('sync.poll', 1, { sourceId: 'gh:github.com', manual: true }, r.principal);
    await r.settle();
    expect((await r.worker.queue.get(manual.id))?.state).toBe('waiting'); // it ran past the gate, and found no credential
  });
});
