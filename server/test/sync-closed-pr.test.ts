/* eslint-disable @typescript-eslint/no-explicit-any */
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAdoConnector, createGithubConnector } from '../src/sections/connectors/index.js';
import {
  createSqliteClosedPrStore, createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createSqliteSyncStateStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db,
} from '../src/sections/storage/index.js';
import { adoPlatform, createCycle, createPrCache, createSourcesService, githubPlatform } from '../src/sections/sync/index.js';

// F02 T025 (#192), the sync side of AC-F02-7.3: when sync sees a cached PR close it writes `closed_pr` once, from the detail it fetched in
// that same poll, and the PR leaves the queue (the cache holds it as closed); a closed PR is not fetched again (checked against the
// mock request logs); when it is reopened on the platform the row goes and the PR returns to the queue. The real connectors, cycle and
// cache run against the mock GitHub and the mock Azure DevOps.

const T0 = Date.UTC(2026, 2, 2, 10);
const POLL = 5 * 60_000;
const OWNER = 'owner-1';

let github: MockGithub;
let ado: MockAdo;
let db: Db;
let now: number;
let cache: ReturnType<typeof createPrCache>;
let cycle: ReturnType<typeof createCycle>;
let ghId: string;
let adoId: string;
let ghHost: string;
let adoHost: string;

const iso = (t: number): string => new Date(t).toISOString().replace('.000Z', 'Z');
const adoPr = (id: number): any => ado.world.allPrs().find((x) => x.pr.id === id)?.pr;
const adoKey = (id: number): any => `ado:${adoHost}/contoso/Billing Platform/billing-api!${id}`;

beforeEach(async () => {
  now = T0;
  const scenario = JSON.parse(JSON.stringify(loadScenario('default'))) as any;
  github = await createMockGithub({ scenario, logDestination: memoryDestination() });
  ado = await createMockAdo({ scenario, flavor: 'services', logDestination: memoryDestination() });
  db = openMemoryStorage();
  let n = 0;
  const ulid = (): never => `ULID${String(++n).padStart(8, '0')}` as never;
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: () => now, ulid, localDay: () => '2026-03-02' });
  const logs = createLoggerFactory({ destination: memoryDestination(), level: 'debug' });
  const gh = createGithubConnector({ logs, now: () => now });
  const az = createAdoConnector({ logs, now: () => now });
  const connectors = { list: () => [gh, az] };
  const credentials = { tokenSource: (src: { sourceId: string }) => ({ getToken: () => Promise.resolve(new Secret(src.sourceId.startsWith('ado:') ? 'mock-ado-pat-tomas' : 'mock-token-priya')) }) };
  const sources = createSqliteSourceStore({ db });
  const identities = createSqliteSourceIdentityStore({ db });
  const service = createSourcesService({ stores: { sources, identities }, unitOfWork: registry.forSection('sync'), connectors, platforms: [githubPlatform, adoPlatform], credentials, ownerId: OWNER, now: () => now });
  cache = createPrCache({ unitOfWork: registry.unitOfWork(), stores: { pullRequests: createSqlitePullRequestStore({ db, now: () => now }), involvement: createSqliteInvolvementStore({ db }) }, now: () => now });
  cycle = createCycle({
    stores: { sources, identities, state: createSqliteSyncStateStore({ db }) }, unitOfWork: registry.unitOfWork(), cache, connectors, credentials,
    excluded: () => Promise.resolve(false), reservePercent: () => Promise.resolve(5), now: () => now, ulid,
  });
  const ghUrl = await github.listen(0);
  const adoUrl = await ado.listen(0);
  ghHost = new URL(ghUrl).host;
  adoHost = new URL(adoUrl).host;
  ghId = (await service.add({ platform: 'github', edition: 'ghes', url: ghUrl })).source.id;
  adoId = (await service.add({ platform: 'ado', edition: 'ado-services', url: `${adoUrl}/contoso` })).source.id;
});
afterEach(async () => {
  await github.close();
  await ado.close();
  db.close();
});

const poll = async (): Promise<void> => {
  for (const id of [ghId, adoId]) await cycle.run(id, { trigger: 'scheduled', signal: new AbortController().signal } as any);
};
const next = async (): Promise<void> => { now += POLL; await poll(); };
const closedRows = (): Promise<any[]> => createSqliteClosedPrStore(db).list(OWNER);
const openKeys = async (): Promise<string[]> => (await cache.list({ state: 'open' })).map((p) => p.prKey);
const askedAbout = (mock: { requestLog: { list(): readonly any[] } }, id: number): number => mock.requestLog.list().filter((r) => new RegExp(`/pull(Request)?s/${id}(/|\\?|$)`).test(String(r.path))).length;

describe('a cached PR closes and is reopened, seen by sync @AC-F02-7.3', () => {
  it('writes closed_pr once when an Azure DevOps PR completes, takes it out of the queue, and never reads it again', async () => {
    await poll();
    expect(await openKeys()).toContain(adoKey(2003));
    expect(await closedRows()).toEqual([]);

    const pr = adoPr(2003);
    pr.status = 'completed';
    pr.closedDate = iso(now + 60_000);
    now += POLL;
    await poll();
    const rows = await closedRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ ownerId: OWNER, prKey: adoKey(2003), platform: 'ado', repo: 'Billing Platform/billing-api', number: 2003, finalState: 'completed', title: pr.title, fetchedAt: now });
    expect(rows[0].closedAt).toBe(Date.parse(pr.closedDate));
    expect(rows[0].url).toContain('/contoso/Billing%20Platform/_git/billing-api/pullrequest/2003');
    expect(rows[0].snapshot).toMatchObject({ comments: expect.any(Array), votes: expect.any(Array), findings: [] });
    expect(await openKeys()).not.toContain(adoKey(2003));
    expect((await cache.get(adoKey(2003)))?.detail.state).not.toBe('open');

    // Not polled again: later polls, over the overlap window and past it, ask the platform nothing about it, and the row is the same one.
    const fetchedAt = rows[0].fetchedAt;
    ado.requestLog.clear();
    for (let i = 0; i < 4; i += 1) await next();
    expect(askedAbout(ado, 2003)).toBe(0);
    expect(await closedRows()).toEqual([expect.objectContaining({ prKey: adoKey(2003), fetchedAt })]);
  });

  it('removes the row and returns the PR to the queue when it is reopened on Azure DevOps', async () => {
    await poll();
    const pr = adoPr(2003);
    pr.status = 'completed';
    pr.closedDate = iso(now + 60_000);
    await next();
    expect(await closedRows()).toHaveLength(1);
    await next();

    pr.status = 'active';
    delete pr.closedDate;
    pr.closedDate = null;
    // Reactivating a PR on Azure DevOps writes a system comment on it, which is what dates the change.
    pr.threads.push({ id: 901, status: 'closed', filePath: null, line: null, iteration: null, properties: {}, comments: [{ id: 1, parentCommentId: 0, author: pr.createdBy, commentType: 'system', content: 'reactivated the pull request', publishedDate: iso(now + 120_000) }] });
    // The platform shows a reopened PR on its list at the next poll.
    await next();
    await next();
    expect(await closedRows()).toEqual([]);
    expect(await openKeys()).toContain(adoKey(2003));
    expect((await cache.get(adoKey(2003)))?.detail.state).toBe('open');
  });

  it('does the same for a GitHub PR that is merged, then reopened', async () => {
    await poll();
    const repo = github.world.repos.find((r) => r.prs.some((p) => p.state === 'open'));
    const gpr = repo?.prs.find((p) => p.state === 'open') as any;
    const key = `gh:${ghHost}/${repo?.fullName}#${gpr.number}`;
    expect(await openKeys()).toContain(key);

    gpr.state = 'closed';
    gpr.merged = true;
    gpr.closedAt = iso(now + 60_000);
    gpr.mergedAt = gpr.closedAt;
    gpr.updatedAt = gpr.closedAt;
    await next();
    const rows = await closedRows();
    expect(rows.filter((r) => r.prKey === key)).toHaveLength(1);
    expect(rows.find((r) => r.prKey === key)).toMatchObject({ platform: 'github', repo: repo?.fullName, number: gpr.number, finalState: 'merged' });
    expect(await openKeys()).not.toContain(key);

    github.requestLog.clear();
    for (let i = 0; i < 3; i += 1) await next();
    expect(askedAbout(github, gpr.number)).toBe(0);

    gpr.state = 'open';
    gpr.merged = false;
    gpr.closedAt = null;
    gpr.mergedAt = null;
    gpr.updatedAt = iso(now + 60_000);
    await next();
    await next();
    expect((await closedRows()).filter((r) => r.prKey === key)).toEqual([]);
    expect(await openKeys()).toContain(key);
  });

  it('writes nothing for a PR that closed before sync ever saw it open', async () => {
    const pr = adoPr(2003);
    pr.status = 'abandoned';
    pr.closedDate = iso(T0 - 60 * 60_000);
    await poll();
    await next();
    expect((await closedRows()).filter((r) => r.prKey === adoKey(2003))).toEqual([]);
  });
});
