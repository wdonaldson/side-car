/* eslint-disable @typescript-eslint/no-explicit-any */
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAdoConnector } from '../src/sections/connectors/index.js';
import {
  createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createSqliteSyncStateStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db,
} from '../src/sections/storage/index.js';
import { adoPlatform, createCycle, createPrCache, createSourcesService, githubPlatform, syncSourceStatus } from '../src/sections/sync/index.js';

// F01 T055 (#592): a PR that cannot be stored is not skipped until the next full refresh. It is tried again at the next polls, a few
// times, without holding the others back; the sync status says what was not stored for as long as that is so, and it says `synced`
// again once it is. The real connector, cycle, cache and status run against the mock Azure DevOps; only the store is made to fail.

const T0 = Date.UTC(2026, 2, 2, 10);
const POLL = 5 * 60_000;
const BAD = 2003;
const OTHERS = [2001, 2002];
const FULL_EVERY = 6;

let ado: MockAdo;
let db: Db;
let now: number;
let sourceId: string;
let host: string;
let cache: ReturnType<typeof createPrCache>;
let cycle: ReturnType<typeof createCycle>;
let stateStore: ReturnType<typeof createSqliteSyncStateStore>;
/** How a store of this PR number goes wrong: `undefined` is well, a number is how many more times it fails. */
let failing: Map<number, number>;
let attempts: Map<number, number>;
let leftOut: Set<string>;
let fullEvery: number;
let unreachable: boolean;
/** PRs whose detail the platform answers in a form the app does not understand. */
let refused: Set<number>;

const key = (id: number): any => `ado:${host}/contoso/Billing Platform/billing-api!${id}`;
const idOf = (prKey: string): number => Number(prKey.split('!')[1]);

beforeEach(async () => {
  now = T0;
  failing = new Map();
  attempts = new Map();
  leftOut = new Set();
  fullEvery = FULL_EVERY;
  unreachable = false;
  refused = new Set();
  const scenario = JSON.parse(JSON.stringify(loadScenario('default'))) as any;
  ado = await createMockAdo({ scenario, flavor: 'services', logDestination: memoryDestination() });
  const url = await ado.listen(0);
  host = new URL(url).host;
  db = openMemoryStorage();
  let n = 0;
  const ulid = (): never => `ULID${String(++n).padStart(8, '0')}` as never;
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: () => now, ulid, localDay: () => '2026-03-02' });
  const logs = createLoggerFactory({ destination: memoryDestination(), level: 'debug' });
  const real = createAdoConnector({ logs, now: () => now });
  // The platform goes away between the list and the fetches when asked to: the cycle stops early.
  const connector = {
    ...real,
    create: (src: any, tokens: any) => {
      const made = real.create(src, tokens);
      const getPrDetail = (...a: Parameters<typeof made.reads.getPrDetail>) => {
        if (unreachable) return Promise.reject(Object.assign(new Error('the platform is unreachable'), { code: 'unreachable' }));
        if (refused.has(idOf(a[0]))) return Promise.reject(Object.assign(new Error('the answer is not understood'), { code: 'unsupported' }));
        return made.reads.getPrDetail(...a);
      };
      return { ...made, reads: { ...made.reads, getPrDetail } };
    },
  };
  const connectors = { list: () => [connector] };
  const credentials = { tokenSource: () => ({ getToken: () => Promise.resolve(new Secret('mock-ado-pat-tomas')) }) };
  const sources = createSqliteSourceStore({ db });
  const identities = createSqliteSourceIdentityStore({ db });
  const service = createSourcesService({ stores: { sources, identities }, unitOfWork: registry.forSection('sync'), connectors, platforms: [githubPlatform, adoPlatform], credentials, ownerId: 'owner-1', now: () => now });
  const real_cache = createPrCache({ unitOfWork: registry.unitOfWork(), stores: { pullRequests: createSqlitePullRequestStore({ db, now: () => now }), involvement: createSqliteInvolvementStore({ db }) }, now: () => now });
  cache = {
    ...real_cache,
    ingest: (input: any, ...rest: any[]) => {
      const id = idOf(input.detail.prKey);
      attempts.set(id, (attempts.get(id) ?? 0) + 1);
      const left = failing.get(id) ?? 0;
      if (left > 0) {
        failing.set(id, left - 1);
        return Promise.reject(new Error('the disk is full'));
      }
      return (real_cache.ingest as any)(input, ...rest);
    },
  } as any;
  stateStore = createSqliteSyncStateStore({ db });
  cycle = createCycle({
    stores: { sources, identities, state: stateStore }, unitOfWork: registry.unitOfWork(), cache, connectors, credentials,
    excluded: (scope: { key: string }) => Promise.resolve(leftOut.has(scope.key)), reservePercent: () => Promise.resolve(5), fullRefreshEvery: () => Promise.resolve(fullEvery), now: () => now, ulid,
  });
  sourceId = (await service.add({ platform: 'ado', edition: 'ado-services', url: `${url}/contoso` })).source.id;
});
afterEach(async () => {
  await ado.close();
  db.close();
});

const poll = async (): Promise<any> => cycle.run(sourceId, { trigger: 'scheduled', signal: new AbortController().signal } as any);
const next = async (): Promise<any> => { now += POLL; return poll(); };
const status = async (): Promise<any> => syncSourceStatus({ sourceId, displayName: 'x', latest: await stateStore.latestCycle(sourceId), latestOk: await stateStore.latestOkCycle(sourceId), now, staleAfterMs: 3 * POLL });
const stored = async (id: number): Promise<boolean> => (await cache.get(key(id))) !== undefined;

describe('a PR that cannot be stored @AC-F01-3.1', () => {
  it('is tried again at the next poll, and the status says it was not stored until it is', async () => {
    failing.set(BAD, 1);
    const first = await poll();
    expect(first.state).toBe('partial');
    expect(first.reason).toBe('1 pull request could not be updated');
    expect(await status()).toMatchObject({ state: 'partial', reason: '1 pull request could not be updated' });
    expect(await stored(BAD)).toBe(false);
    for (const id of OTHERS) expect(await stored(id)).toBe(true);

    const second = await next();
    expect(second.state).toBe('ok');
    expect(await stored(BAD)).toBe(true);
    expect(await status()).toMatchObject({ state: 'synced' });
  });

  it('is tried a few times, not for ever; the others are stored and kept up to date meanwhile; the status keeps saying so', async () => {
    failing.set(BAD, 1_000);
    await poll();
    for (let i = 0; i < 6; i += 1) await next();
    // Three tries (the first poll and two more), and then no more until the full refresh: the cycles in between do not ask for it.
    expect(attempts.get(BAD)).toBeLessThanOrEqual(3 + 1);
    expect(attempts.get(BAD)).toBeGreaterThanOrEqual(3);
    expect(await status()).toMatchObject({ state: 'partial', reason: '1 pull request could not be updated' });
    for (const id of OTHERS) expect(await stored(id)).toBe(true);

    // The others go on being read and stored: a label added to one reaches the cache while the bad one still fails.
    (ado.world.allPrs().find((x) => x.pr.id === OTHERS[0])?.pr as any).labels.push('needs-docs');
    await next();
    expect(((await cache.get(key(OTHERS[0] as number)))?.detail as any).labels).toContain('needs-docs');
  });

  it('is stored by the next full refresh once what was wrong is mended, and the status is synced again', async () => {
    failing.set(BAD, 1_000);
    await poll();
    for (let i = 0; i < 3; i += 1) await next();
    expect(await stored(BAD)).toBe(false);
    failing.set(BAD, 0);
    // No more tries before the full refresh (every FULL_EVERY cycles), which reads every open PR.
    let polls = 0;
    while (!(await stored(BAD)) && polls < FULL_EVERY + 1) { await next(); polls += 1; }
    expect(await stored(BAD)).toBe(true);
    expect(await status()).toMatchObject({ state: 'synced' });
  });

  it('is stored by the full refresh when it closed after its tries were used up', async () => {
    failing.set(BAD, 1_000);
    await poll();
    for (let i = 0; i < 3; i += 1) await next();
    expect(await stored(BAD)).toBe(false);
    failing.set(BAD, 0);
    // The PR is completed: the full refresh lists only open PRs, so it asks for the PR it could not store by its key.
    const pr = ado.world.allPrs().find((x) => x.pr.id === BAD)?.pr as any;
    pr.status = 'completed';
    pr.closedDate = new Date(now).toISOString().replace('.000Z', 'Z');
    let polls = 0;
    while (!(await stored(BAD)) && polls < FULL_EVERY + 1) { await next(); polls += 1; }
    expect(await stored(BAD)).toBe(true);
    expect(((await cache.get(key(BAD)))?.detail as any).state).not.toBe('open');
    expect(await status()).toMatchObject({ state: 'synced' });
  });

  it('is dropped, with no request about it, when its repository is excluded; the status clears', async () => {
    failing.set(BAD, 1_000);
    await poll();
    expect((await status()).state).toBe('partial');
    leftOut.add(String(key(BAD)).replace(/!\d+$/, ''));
    ado.requestLog.clear();
    attempts.clear();
    const after = await next();
    expect(attempts.get(BAD) ?? 0).toBe(0);
    expect(ado.requestLog.list().filter((r: any) => /billing-api/.test(String(r.path))).length).toBe(0);
    expect(after.state).toBe('ok');
    expect(await status()).toMatchObject({ state: 'synced' });
  });

  it('earns one more try for a new change on a PR that used its tries, and no more for the same change', async () => {
    fullEvery = 1_000; // no full refresh here: only what a poll's hints and the retries ask for
    failing.set(BAD, 1_000);
    await poll();
    for (let i = 0; i < 4; i += 1) await next();
    const used = attempts.get(BAD) as number;
    await next();
    expect(attempts.get(BAD)).toBe(used);
    (ado.world.allPrs().find((x) => x.pr.id === BAD)?.pr as any).labels.push('needs-docs');
    await next();
    expect(attempts.get(BAD)).toBe(used + 1);
    await next();
    await next();
    expect(attempts.get(BAD)).toBe(used + 1);
  });

  // #606: the counter of the full refresh (and what it saw excluded) moves only when the cycle read everything it was to.
  it('does not count a full refresh whose cycle stopped before it read everything', async () => {
    fullEvery = 2;
    const sinceFull = async (): Promise<number | undefined> => {
      const token = (await stateStore.getCursor(sourceId, '', 'full-refresh'))?.cursorToken;
      return token == null ? undefined : (JSON.parse(token) as { sinceFull: number }).sinceFull;
    };
    await poll(); // the first sync is a full read
    expect(await sinceFull()).toBe(0);
    await next(); // not due: counts one
    expect(await sinceFull()).toBe(1);
    unreachable = true;
    const stopped = await next(); // due, and stops at the first fetch
    expect(stopped.state).toBe('failed');
    expect(await sinceFull()).toBe(1);
    unreachable = false;
    await next(); // still due: the full read is made, and now it counts
    expect(await sinceFull()).toBe(0);
  });

  // #615: a PR whose read is refused is not a PR that is up to date.
  it('says so, and tries again, when the platform answers a PR in a form the app does not understand', async () => {
    refused = new Set([BAD]);
    const first = await poll();
    expect(first.state).toBe('partial');
    expect(first.reason).toBe('1 pull request could not be updated');
    expect(await status()).toMatchObject({ state: 'partial', reason: '1 pull request could not be updated' });
    for (const id of OTHERS) expect(await stored(id)).toBe(true);
    expect(await stored(BAD)).toBe(false);
    refused = new Set();
    await next();
    expect(await stored(BAD)).toBe(true);
    expect(await status()).toMatchObject({ state: 'synced' });
  });

  // PRs skipped by an older version moved the cursor past them and left no record (the PR stays cached, stale): they come back without the user asking.
  it('reads the PRs again, at the next poll and without being asked, for a source an older version left no record for', async () => {
    fullEvery = 1_000;
    await poll();
    const all = [BAD, ...OTHERS];
    for (const id of all) expect(await stored(id)).toBe(true);
    await next(); // the record exists now
    const asked = (id: number): number => ado.requestLog.list().filter((r: any) => new RegExp(`/pullrequests/${id}(\\?|$)`, 'i').test(String(r.path))).length;
    const before = OTHERS.map(asked);
    await next();
    expect(OTHERS.map(asked)).toEqual(before); // nothing changed: these are not read again
    // What the older version left: the cursor past everything, and no record of PRs it did not read.
    db.prepare("DELETE FROM sync_cursor WHERE kind = 'store-failures'").run();
    db.prepare("UPDATE sync_cursor SET cursor_at = ? WHERE kind = 'changes'").run(now + 60_000);
    await next();
    for (const [i, id] of OTHERS.entries()) expect(asked(id), `PR ${id}`).toBeGreaterThan(before[i] as number);
    expect(await status()).toMatchObject({ state: 'synced' });
    // Once: the record is there again, and the next poll reads nothing more.
    const after = OTHERS.map(asked);
    await next();
    expect(OTHERS.map(asked)).toEqual(after);
  });
});
