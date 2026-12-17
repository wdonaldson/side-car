/* eslint-disable @typescript-eslint/no-explicit-any */
import type { ChangeEvent, SourceConnector } from '@prdash/contracts';
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAdoConnector, createGithubConnector } from '../src/sections/connectors/index.js';
import {
  createSqliteEventLog, createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createSqliteSyncStateStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db,
} from '../src/sections/storage/index.js';
import { adoPlatform, createCycle, createPrCache, createSourcesService, createVisiblePrs, githubPlatform, type Cycle, type PrCache, type SourcesService } from '../src/sections/sync/index.js';

// F01 T017: one poll of one source against the mock platforms, with the real connectors. It reads what changed, caches it, derives
// the change events in the same transaction, records the cycle, and never writes to the platform (FR-010). A source that is out
// of budget pauses alone and says when it may try again.

const OWNER = 'owner-1';
const GH_TOKEN = 'mock-token-priya';
const ADO_TOKEN = 'mock-ado-pat-tomas';
const T0 = Date.UTC(2026, 2, 2, 10);

let github: MockGithub;
let ado: MockAdo;
let db: Db;
let now = T0;
let hasCredential = true;
let excluded = new Set<string>();
let sources: SourcesService;
let cache: PrCache;
let cycle: Cycle;
let makeCycle: (extra?: Partial<Parameters<typeof createCycle>[0]>) => Cycle;
/** What GitHub says is left, in place of what the mock says: the mock's allowance is 5000, far from the reserve. */
/** The options each read was handed, so a test sees what the cycle told the connector. */
let readOptions: { read: string; options: unknown }[] = [];
let rateOverride: { limit: number; remaining: number; resetAt: number } | undefined;
let ghId = '';
let adoId = '';
let counter = 0;
const activity: unknown[] = [];

const scenario = (): any => JSON.parse(JSON.stringify(loadScenario('default')));

beforeEach(async () => {
  now = T0;
  hasCredential = true;
  rateOverride = undefined;
  readOptions = [];
  excluded = new Set();
  counter = 0;
  activity.length = 0;
  const s = scenario();
  github = await createMockGithub({ scenario: s, logDestination: memoryDestination() });
  const ghUrl = await github.listen(0);
  ado = await createMockAdo({ scenario: s, flavor: 'services', logDestination: memoryDestination() });
  const adoUrl = await ado.listen(0);
  db = openMemoryStorage();
  const ulid = (): never => `ULID${String(++counter).padStart(8, '0')}` as never;
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: () => now, ulid, localDay: () => '2026-03-02' });
  const logs = createLoggerFactory({ destination: memoryDestination(), level: 'debug' });
  const withRate = (c: SourceConnector): SourceConnector => ({
    ...c,
    create: (src, tokens) => {
      const made = c.create(src, tokens);
      const reads = {
        ...made.reads,
        rateBudget: () => ({ ...made.reads.rateBudget(), ...(rateOverride ?? {}) }),
        changeSource: (...a: Parameters<typeof made.reads.changeSource>) => (readOptions.push({ read: 'changeSource', options: a[3] }), made.reads.changeSource(...a)),
        involvement: (...a: Parameters<typeof made.reads.involvement>) => (readOptions.push({ read: 'involvement', options: a[3] }), made.reads.involvement(...a)),
      };
      return { ...made, reads };
    },
  });
  const connectors = { list: () => [withRate(createGithubConnector({ logs })), createAdoConnector({ logs })] };
  const credentials = { tokenSource: (src: { sourceId: string }) => (hasCredential ? { getToken: () => Promise.resolve(new Secret(src.sourceId.startsWith('ado:') ? ADO_TOKEN : GH_TOKEN)) } : undefined) };
  const sourceStore = createSqliteSourceStore({ db });
  const identities = createSqliteSourceIdentityStore({ db });
  sources = createSourcesService({ stores: { sources: sourceStore, identities }, unitOfWork: registry.forSection('sync'), connectors, platforms: [githubPlatform, adoPlatform], credentials, ownerId: OWNER, now: () => now });
  cache = createPrCache({ unitOfWork: registry.unitOfWork(), stores: { pullRequests: createSqlitePullRequestStore({ db, now: () => now }), involvement: createSqliteInvolvementStore({ db }) }, now: () => now });
  makeCycle = (extra = {}) => createCycle({
    stores: { sources: sourceStore, identities, state: createSqliteSyncStateStore({ db }) },
    unitOfWork: registry.unitOfWork(),
    cache, connectors, credentials,
    excluded: (scope) => Promise.resolve(excluded.has(scope.key)),
    reservePercent: () => Promise.resolve(10),
    now: () => now, ulid,
    activity: (data) => { activity.push(data); return Promise.resolve(); },
    ...extra,
  });
  cycle = makeCycle();
  ghId = (await sources.add({ platform: 'github', edition: 'ghes', url: ghUrl })).source.id;
  adoId = (await sources.add({ platform: 'ado', edition: 'ado-services', url: `${adoUrl}/contoso` })).source.id;
});
afterEach(async () => {
  await github.close();
  await ado.close();
  db.close();
});

const run = (sourceId: string, trigger: 'scheduled' | 'manual' = 'scheduled') => cycle.run(sourceId, { trigger, signal: new AbortController().signal });
const events = (sourceId: string): Promise<ChangeEvent[]> => createSqliteEventLog({ db, now: () => now, ulid: () => `X${++counter}` as never }).readAfter(0, 10_000).then((all) => all.filter((e) => e.sourceId === sourceId));
const prEvents = async (sourceId: string): Promise<ChangeEvent[]> => (await events(sourceId)).filter((e) => !e.kind.startsWith('sync.'));
const kinds = (list: readonly ChangeEvent[]): string[] => list.map((e) => e.kind);

describe('a GitHub poll', () => {
  it('reads every open PR on the first poll, caches them, records them as discovered history and writes nothing ', async () => {
    const result = await run(ghId);
    expect(result).toMatchObject({ state: 'ok' });
    expect(result.state === 'ok' && result.prsChanged).toBeGreaterThan(0);

    const cached = await cache.list();
    expect(cached.length).toBe(github.world.repos.flatMap((r) => r.prs).filter((p) => p.state === 'open').length);
    expect(cached.every((p) => p.sourceId === ghId)).toBe(true);

    const log = await prEvents(ghId);
    expect(new Set(kinds(log))).toEqual(new Set(['pr.discovered']));
    expect(log.every((e) => e.backfill)).toBe(true);
    expect(log.length).toBe(cached.length);
    expect(github.writeLog.list()).toEqual([]);
  });

  it('records the cycle, one cycle event and one Activity entry, and moves the cursor to the platform time of the newest change', async () => {
    const result = await run(ghId);
    const cycleId = result.state === 'gone' ? '' : result.cycleId;
    const state = createSqliteSyncStateStore({ db });
    expect(await state.cycle(cycleId)).toMatchObject({ state: 'ok', trigger: 'scheduled', startedAt: T0, finishedAt: T0, partialReason: null });
    const cursor = await state.getCursor(ghId, '', 'changes');
    const newest = Math.max(...github.world.repos.flatMap((r) => r.prs).filter((p) => p.state === 'open').map((p) => Date.parse(p.updatedAt)));
    expect(cursor).toMatchObject({ cursorAt: newest, lastFullAt: T0 });
    expect(kinds(await events(ghId)).filter((k) => k.startsWith('sync.'))).toEqual(['sync.cycle.completed']);
    expect(activity).toEqual([expect.objectContaining({ kind: 'sync', source: ghId, prsChanged: result.state === 'gone' ? 0 : result.prsChanged })]);
    expect(activity[0]).not.toHaveProperty('partial');
  });

  it('a second poll with nothing new adds no PR event, however many times it runs ', async () => {
    await run(ghId);
    const first = (await prEvents(ghId)).length;
    now += 5 * 60_000;
    await run(ghId);
    now += 5 * 60_000;
    await run(ghId);
    expect((await prEvents(ghId)).length).toBe(first);
    expect(kinds(await events(ghId)).filter((k) => k === 'sync.cycle.completed')).toHaveLength(3);
    expect((await cache.list()).length).toBe(first);
    expect(github.writeLog.list()).toEqual([]);
  });

  it('a new comment is one event after the first poll, and not again on the next @AC-F01-2.3', async () => {
    await run(ghId);
    const pr = github.world.repos.find((r) => r.name === 'web-app')?.prs.find((p) => p.state === 'open') as NonNullable<MockGithub['world']['repos'][number]['prs'][number]>;
    pr.issueComments.push({ id: 777_001, user: 'tomas-berg', body: 'Please add a test.', createdAt: new Date(T0 + 60_000).toISOString() });
    pr.updatedAt = new Date(T0 + 60_000).toISOString();
    now += 5 * 60_000;
    await run(ghId);
    await run(ghId);
    const added = (await prEvents(ghId)).filter((e) => e.kind === 'comment.added');
    expect(added.filter((e) => e.platformAt === T0 + 60_000)).toHaveLength(1);
    expect(added.every((e) => !e.backfill)).toBe(true);
  });

  it('skips a repo that is excluded: its PRs are never read', async () => {
    excluded = new Set([`${ghId}/contoso/web-app`]);
    await run(ghId);
    const keys = (await cache.list()).map((p) => p.prKey);
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.some((k) => k.includes('/contoso/web-app#'))).toBe(false);
    expect(github.requestLog.list().some((r) => r.path.includes('web-app'))).toBe(false);
  });
});

describe('exclusions @AC-F01-4.1', () => {
  const webApp = (): string => `${ghId}/contoso/web-app`;
  const visible = () => createVisiblePrs({ cache, excluded: (scope) => Promise.resolve(excluded.has(scope.key)) });
  /** Whether any request after the first `from` named `text`: in its path, query or GraphQL. */
  const askedAbout = (text: string, from: number): boolean => github.requestLog.list().slice(from).some((r) => `${r.path}${r.query ?? ''}${r.graphql?.query ?? ''}${JSON.stringify(r.graphql?.variables ?? '')}`.includes(text));
  const inWebApp = (items: readonly { prKey: string }[]): number => items.filter((p) => p.prKey.includes('/contoso/web-app#')).length;

  it('asks the platform nothing about an excluded repo, and tells the connector what is excluded', async () => {
    excluded = new Set([webApp()]);
    await run(ghId);
    expect(github.requestLog.count({ mentions: 'web-app' })).toBe(0);
    expect(github.requestLog.count()).toBeGreaterThan(0);
    expect(readOptions.length).toBeGreaterThan(0);
    for (const r of readOptions) expect(r.options).toEqual({ excluded: [webApp()] });
  });

  it('hides the PRs of an excluded repo in every read, keeps their rows, and shows them again without a request', async () => {
    await run(ghId);
    const before = (await visible().list()).length;
    expect(inWebApp(await visible().list())).toBeGreaterThan(0);

    excluded = new Set([webApp()]);
    const hidden = await visible().list();
    expect(inWebApp(hidden)).toBe(0);
    expect(hidden.length).toBeLessThan(before);
    expect(inWebApp(await cache.list())).toBeGreaterThan(0);
    const one = (await cache.list()).find((p) => p.prKey.includes('/contoso/web-app#'));
    expect(await visible().get(one?.prKey as never)).toBeUndefined();

    excluded = new Set();
    const asked = github.requestLog.count();
    expect((await visible().list()).length).toBe(before);
    expect(await visible().get(one?.prKey as never)).toBeDefined();
    expect(github.requestLog.count()).toBe(asked);
  });

  it('a repo excluded after it was synced is left alone by the next poll, and read again when included', async () => {
    await run(ghId);
    excluded = new Set([webApp()]);
    now += 5 * 60_000;
    const from = github.requestLog.count();
    await run(ghId);
    expect(askedAbout('web-app', from)).toBe(false);
    excluded = new Set();
    now += 5 * 60_000;
    const again = github.requestLog.count();
    await run(ghId);
    expect(askedAbout('web-app', again)).toBe(true);
  });
});

describe('the full refresh', () => {
  const entries = () => github.requestLog.list();
  /** The PR reads (GraphQL) and the change searches that had a cursor, since request number `from`. */
  const since = (from: number) => {
    const seen = entries().slice(from);
    return {
      reads: seen.filter((r) => r.graphql !== undefined).length,
      cursored: seen.filter((r) => r.path.endsWith('/search/issues') && decodeURIComponent(r.query ?? '').includes('updated:>=')).length,
      searches: seen.filter((r) => r.path.endsWith('/search/issues')).length,
    };
  };
  const step = async (c: Cycle) => {
    now += 5 * 60_000;
    const from = entries().length;
    expect(await c.run(ghId, { trigger: 'scheduled', signal: new AbortController().signal })).toMatchObject({ state: 'ok' });
    return since(from);
  };

  it('lists the open PRs without the cursor every Nth cycle, and reads them all again, and only then', async () => {
    const every = makeCycle({ fullRefreshEvery: () => Promise.resolve(3) });
    const first = await step(every);
    expect(first.cursored).toBe(0);
    expect(first.reads).toBeGreaterThan(0);
    const second = await step(every);
    const third = await step(every);
    // An incremental cycle re-reads only what is at the cursor's edge (the overlap), a few PRs, not the open ones.
    for (const incremental of [second, third]) {
      expect(incremental.cursored).toBeGreaterThan(0);
      expect(incremental.reads).toBeLessThan(first.reads / 2);
    }
    const fourth = await step(every);
    expect(fourth.cursored).toBe(0);
    expect(fourth.reads).toBe(first.reads);
    expect((await step(every)).cursored).toBeGreaterThan(0);
  });

  it('reads a repo that was excluded and is included again at once, not at the next full refresh @AC-F01-4.1', async () => {
    const c = makeCycle({ fullRefreshEvery: () => Promise.resolve(30) });
    await step(c);
    excluded = new Set([`${ghId}/contoso/web-app`]);
    const from = entries().length;
    await step(c);
    expect(github.requestLog.list().slice(from).some((r) => `${r.path}${r.query ?? ''}${JSON.stringify(r.graphql?.variables ?? '')}`.includes('web-app'))).toBe(false);

    excluded = new Set();
    const back = entries().length;
    const again = await step(c);
    expect(again.reads).toBeGreaterThan(0);
    expect(github.requestLog.list().slice(back).some((r) => JSON.stringify(r.graphql?.variables ?? '').includes('web-app'))).toBe(true);
    // Only that repo: the others were not read again.
    expect(github.requestLog.list().slice(back).some((r) => JSON.stringify(r.graphql?.variables ?? '').includes('billing-api'))).toBe(false);
    expect((await step(c)).reads).toBeLessThan(again.reads);
  });

  it('does not count a cycle that could not list, so a source that was unreachable does not run its full refresh early', async () => {
    const c = makeCycle({ fullRefreshEvery: () => Promise.resolve(3) });
    await step(c);
    await step(c);
    github.faults.add({ kind: 'offline', mode: 'reset' });
    now += 5 * 60_000;
    expect(await c.run(ghId, { trigger: 'scheduled', signal: new AbortController().signal })).toMatchObject({ state: 'failed' });
    github.faults.clear();
    // Two cycles have counted, not three: this one is still incremental, the next one is the full refresh.
    expect((await step(c)).cursored).toBeGreaterThan(0);
    expect((await step(c)).cursored).toBe(0);
  });
});

describe('an Azure DevOps poll', () => {
  it('reads the open PRs, caches them as discovered history and writes nothing ', async () => {
    const result = await run(adoId);
    expect(result).toMatchObject({ state: 'ok' });
    const cached = (await cache.list()).filter((p) => p.sourceId === adoId);
    expect(cached.length).toBeGreaterThan(0);
    const log = await prEvents(adoId);
    expect(new Set(kinds(log))).toEqual(new Set(['pr.discovered']));
    expect(log.every((e) => e.backfill)).toBe(true);
    expect(ado.writeLog.list()).toEqual([]);

    const again = (await prEvents(adoId)).length;
    now += 5 * 60_000;
    await run(adoId);
    expect((await prEvents(adoId)).length).toBe(again);
  });
});

describe('a source that cannot be polled', () => {
  it('without a credential throws a no-credential error: the job waits for one', async () => {
    hasCredential = false;
    await expect(run(ghId)).rejects.toMatchObject({ name: 'CycleError', code: 'no-credential' });
    expect(await createSqliteSyncStateStore({ db }).latestCycle(ghId)).toBeUndefined();
  });

  it('that was removed answers gone, and starts nothing', async () => {
    await sources.remove(ghId);
    expect(await run(ghId)).toEqual({ state: 'gone' });
  });

  it('pauses alone when it hits its rate limit, keeps what it had, and does not ask again before it may', async () => {
    await run(ghId);
    const before = (await prEvents(ghId)).length;
    github.faults.add({ kind: 'primary-rate-limit' });
    now += 5 * 60_000;
    const limited = await run(ghId);
    expect(limited).toMatchObject({ state: 'partial', reason: 'rate-limited' });
    const resumeAt = limited.state === 'partial' ? limited.resumeAt : undefined;
    expect(resumeAt).toBeGreaterThan(now);
    expect(await createSqliteSyncStateStore({ db }).getBudget(ghId)).toMatchObject({ resumeAt, kind: 'retry-after' });

    // Shut: no request goes out at all until the reset.
    github.faults.clear();
    const requests = github.requestLog.list().length;
    expect(await run(ghId)).toMatchObject({ state: 'partial', reason: 'rate-limited', resumeAt });
    expect(github.requestLog.list().length).toBe(requests);
    expect((await prEvents(ghId)).length).toBe(before);

    // Another source is not held by it.
    expect(await run(adoId)).toMatchObject({ state: 'ok' });

    // Open again after the reset: the cycle goes through.
    now = (resumeAt ?? now) + 1000;
    expect(await run(ghId)).toMatchObject({ state: 'ok' });
    expect(await createSqliteSyncStateStore({ db }).getBudget(ghId)).toMatchObject({ resumeAt: null });
  });

  it('stops at the reserve the user left, keeps what it read, and asks nothing more until the window resets @AC-F01-3.1', async () => {
    const MIN = 60_000;
    rateOverride = { limit: 100, remaining: 5, resetAt: now + 30 * MIN };
    const one = makeCycle({ concurrency: 1 });
    const first = await one.run(ghId, { trigger: 'scheduled', signal: new AbortController().signal });
    expect(first).toMatchObject({ state: 'partial', reason: 'rate reserve reached', resumeAt: now + 30 * MIN });
    expect(first).toMatchObject({ prsChanged: 1 });
    expect(await createSqliteSyncStateStore({ db }).getBudget(ghId)).toMatchObject({ limit: 100, remaining: 5, resetAt: now + 30 * MIN, resumeAt: null });

    // Shut: neither the next scheduled poll nor Sync now spends what is left for the user's own tools.
    const requests = github.requestLog.list().length;
    now += 5 * MIN;
    expect(await one.run(ghId, { trigger: 'scheduled', signal: new AbortController().signal })).toMatchObject({ state: 'partial', reason: 'rate reserve reached', resumeAt: T0 + 30 * MIN });
    expect(await one.run(ghId, { trigger: 'manual', signal: new AbortController().signal })).toMatchObject({ state: 'partial', reason: 'rate reserve reached' });
    expect(github.requestLog.list().length).toBe(requests);

    // Another source is not held by it.
    expect(await run(adoId)).toMatchObject({ state: 'ok' });

    // The window resets: the poll goes through and reads the rest.
    now = T0 + 30 * MIN + 1000;
    rateOverride = undefined;
    const rest = await run(ghId);
    expect(rest).toMatchObject({ state: 'ok' });
    expect(rest).toMatchObject({ prsChanged: expect.any(Number) });
    expect(rest.state === 'ok' ? rest.prsChanged : 0).toBeGreaterThan(0);
  });

  it('with a reserve of zero, reads on while anything is left @AC-F01-3.1', async () => {
    rateOverride = { limit: 100, remaining: 5, resetAt: now + 30 * 60_000 };
    const open = makeCycle({ concurrency: 1, reservePercent: () => Promise.resolve(0) });
    expect(await open.run(ghId, { trigger: 'scheduled', signal: new AbortController().signal })).toMatchObject({ state: 'ok' });
  });

  it('backs off for a secondary limit by the time the platform asks, on each platform, and the other source keeps syncing @AC-F01-3.1', async () => {
    github.faults.add({ kind: 'secondary-rate-limit', retryAfterSeconds: 120 });
    ado.faults.add({ kind: 'throttle', retryAfterSeconds: 60 });
    const before = Date.now();
    const gh = await run(ghId);
    const az = await run(adoId);
    expect(gh).toMatchObject({ state: 'partial', reason: 'rate-limited' });
    expect(az).toMatchObject({ state: 'partial', reason: 'rate-limited' });
    // The connector reads the wait against its own clock (the real one here); each is the wait the platform named, not a default.
    const ghAt = gh.state === 'partial' ? (gh.resumeAt ?? 0) : 0;
    const azAt = az.state === 'partial' ? (az.resumeAt ?? 0) : 0;
    expect(ghAt).toBeGreaterThanOrEqual(before + 120_000);
    expect(ghAt).toBeLessThan(Date.now() + 121_000);
    expect(azAt).toBeGreaterThanOrEqual(before + 60_000);
    expect(azAt).toBeLessThan(Date.now() + 61_000);
    expect(ghAt - azAt).toBeGreaterThan(30_000);

    // One that is clear syncs while the other waits.
    ado.faults.clear();
    now = azAt + 1000;
    expect(await run(adoId)).toMatchObject({ state: 'ok' });
    expect(await run(ghId)).toMatchObject({ state: 'partial', reason: 'rate-limited', resumeAt: ghAt });
  });
});
