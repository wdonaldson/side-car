/* eslint-disable @typescript-eslint/no-explicit-any */
import { queueEngineFacts } from './fakes/queue-engine-facts.js';
import type { Principal, Ulid } from '@prdash/contracts';
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAdoConnector, createGithubConnector } from '../src/sections/connectors/index.js';
import { DEFAULT_WEIGHTS, createCacheQueuePort, type Queue } from '../src/sections/ranking/index.js';
import { createQueue } from '../src/sections/ranking/test/views-support.js';
import {
  createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createSqliteSyncStateStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db,
} from '../src/sections/storage/index.js';
import { adoPlatform, createCycle, createIdentityReader, createPrCache, createSourcesService, createVisiblePrs, githubPlatform } from '../src/sections/sync/index.js';

// F02 T044 (AC-F02-1.5) on both mocks: the real connectors, sync cycle and cache feed the queue. A draft on each platform is left out
// by default and counted as hidden; with "Show draft PRs" on it is listed with its flag and is not in Ready to merge or the fast path;
// and a draft marked ready on the platform joins the queue at the next sync, on its own, with no setting changed.

const OWNER = 'owner-1';
const T0 = Date.UTC(2026, 2, 2, 10);
const who: Principal = { id: OWNER as Ulid, kind: 'local' };
const ALWAYS = { timeZone: 'UTC', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as never, start: '00:00', end: '23:59' };

let github: MockGithub;
let ado: MockAdo;
let db: Db;
beforeEach(() => {
  db = openMemoryStorage();
});
afterEach(async () => {
  await github.close();
  await ado.close();
  db.close();
});

interface Rig { queue: Queue; sync(): Promise<void>; show(on: boolean): void; numbers(view: string): Promise<string[]> }

async function connect(): Promise<Rig> {
  const scenario = JSON.parse(JSON.stringify(loadScenario('default')));
  github = await createMockGithub({ scenario, logDestination: memoryDestination() });
  ado = await createMockAdo({ scenario, flavor: 'services', logDestination: memoryDestination() });
  let n = 0;
  const ulid = (): never => `ULID${String(++n).padStart(8, '0')}` as never;
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: () => T0, ulid, localDay: () => '2026-03-02' });
  const logs = createLoggerFactory({ destination: memoryDestination(), level: 'debug' });
  // The Azure DevOps connector shares one open-PR list for a minute within a cycle: a second sync is a poll interval later.
  let polled = Date.now();
  const all = [createGithubConnector({ logs }), createAdoConnector({ logs, now: () => polled })];
  const connectors = { list: () => all };
  const credentials = { tokenSource: (src: { sourceId: string }) => ({ getToken: () => Promise.resolve(new Secret(src.sourceId.startsWith('ado:') ? 'mock-ado-pat-tomas' : 'mock-token-priya')) }) };
  const sources = createSqliteSourceStore({ db });
  const identities = createSqliteSourceIdentityStore({ db });
  const service = createSourcesService({ stores: { sources, identities }, unitOfWork: registry.forSection('sync'), connectors, platforms: [githubPlatform, adoPlatform], credentials, ownerId: OWNER, now: () => T0 });
  // The sync clock moves between syncs, as it does: a PR fetched again is stamped with a later time.
  let clock = T0;
  const cache = createPrCache({ unitOfWork: registry.unitOfWork(), stores: { pullRequests: createSqlitePullRequestStore({ db, now: () => clock }), involvement: createSqliteInvolvementStore({ db }) }, now: () => clock });
  const cycle = createCycle({
    stores: { sources, identities, state: createSqliteSyncStateStore({ db }) }, unitOfWork: registry.unitOfWork(), cache, connectors, credentials,
    excluded: () => Promise.resolve(false), reservePercent: () => Promise.resolve(5), now: () => clock, ulid,
  });
  const ghSource = (await service.add({ platform: 'github', edition: 'ghes', url: await github.listen(0) })).source;
  const azSource = (await service.add({ platform: 'ado', edition: 'ado-services', url: `${await ado.listen(0)}/contoso` })).source;
  const sync = async (): Promise<void> => {
    polled += 5 * 60_000;
    clock += 5 * 60_000;
    for (const id of [ghSource.id, azSource.id]) expect((await cycle.run(id, { trigger: 'manual', signal: new AbortController().signal })).state).toBe('ok');
  };
  await sync();
  let showDrafts = false;
  const queue = createQueue({
    port: createCacheQueuePort({
      prs: createVisiblePrs({ cache, excluded: () => Promise.resolve(false) }), engineFacts: queueEngineFacts(cache), sources, identities: createIdentityReader({ stores: { sources, identities } }),
      sizeBudgetFor: () => Promise.resolve(400), defaultP75Hours: () => Promise.resolve(24), workingWindow: () => Promise.resolve(ALWAYS), now: () => T0 + 3 * 24 * 3_600_000,
    }),
    settings: () => Promise.resolve({ weights: DEFAULT_WEIGHTS, defaultP75Hours: 24, sizeBudget: 400, showDrafts }),
  });
  return {
    queue, sync, show: (on) => { showDrafts = on; },
    numbers: async (view) => (await queue.select(who, { view: view as never, limit: '500' })).items.map((i) => `${i.source}#${i.number}`).sort(),
  };
}

const GH_DRAFT = 'github#102';
const ADO_DRAFT = 'ado#2002';

describe('drafts in the queue, on both platforms', () => {
  it('@AC-F02-1.5 hides a draft from every view and the total by default, and says how many', async () => {
    const rig = await connect();
    const all = await rig.queue.select(who, { view: 'all', limit: '500' });
    const listed = all.items.map((i) => `${i.source}#${i.number}`);
    expect(listed).not.toContain(GH_DRAFT);
    expect(listed).not.toContain(ADO_DRAFT);
    expect(all.hiddenDrafts).toBeGreaterThanOrEqual(2);
    expect(all.all).toBe(all.items.length);
    expect((await rig.queue.select(who, { q: 'WIP', limit: '500' })).items.some((i) => i.title.startsWith('WIP'))).toBe(false);
  });

  it('@AC-F02-1.5 lists them with a draft flag when the setting is on, and never in Ready to merge or the fast path', async () => {
    const rig = await connect();
    const hidden = (await rig.queue.select(who, { view: 'all' })).hiddenDrafts;
    rig.show(true);
    const all = await rig.queue.select(who, { view: 'all', limit: '500' });
    const flagged = all.items.filter((i) => i.draft === true).map((i) => `${i.source}#${i.number}`);
    expect(flagged).toEqual(expect.arrayContaining([GH_DRAFT, ADO_DRAFT]));
    expect(flagged).toHaveLength(hidden);
    expect(all.hiddenDrafts).toBe(0);
    for (const view of ['ready', 'fast']) for (const f of flagged) expect(await rig.numbers(view), `${view} ${f}`).not.toContain(f);
  });

  it('@AC-F02-1.5 a draft marked ready on GitHub joins the queue at the next sync, with the setting still off', async () => {
    const rig = await connect();
    expect(await rig.numbers('all')).not.toContain(GH_DRAFT);
    const pr = (await github.app.inject({ method: 'GET', url: '/repos/contoso/web-app/pulls/102', headers: { authorization: 'Bearer mock-token-priya' } })).json() as any;
    const res = await github.app.inject({
      method: 'POST', url: '/graphql', headers: { authorization: 'Bearer mock-token-priya' },
      payload: { query: 'mutation M($pullRequestId: ID!) { markPullRequestReadyForReview(input: {pullRequestId: $pullRequestId}) { pullRequest { id isDraft } } }', variables: { pullRequestId: pr.node_id } },
    });
    expect((res.json() as any).data.markPullRequestReadyForReview.pullRequest.isDraft).toBe(false);
    expect(await rig.numbers('all')).not.toContain(GH_DRAFT);
    await rig.sync();
    const after = await rig.queue.select(who, { view: 'all', limit: '500' });
    const row = after.items.find((i) => i.source === 'github' && i.number === 102);
    expect(row).toBeDefined();
    expect(row?.draft).toBeUndefined();
  });

  it('@AC-F02-1.5 a draft published on Azure DevOps joins the queue at the next sync, with the setting still off', async () => {
    const rig = await connect();
    expect(await rig.numbers('all')).not.toContain(ADO_DRAFT);
    const res = await ado.app.inject({
      method: 'PATCH', url: '/contoso/Billing%20Platform/_apis/git/pullrequests/2002?api-version=7.1',
      headers: { authorization: `Basic ${Buffer.from(':mock-ado-pat-tomas').toString('base64')}` }, payload: { isDraft: false },
    });
    expect(res.statusCode).toBe(200);
    await rig.sync();
    const row = (await rig.queue.select(who, { view: 'all', limit: '500' })).items.find((i) => i.source === 'ado' && i.number === 2002);
    expect(row).toBeDefined();
    expect(row?.draft).toBeUndefined();
  });
});

// #651 (F02 plan D5a): Azure DevOps gives the changed files with no line counts, so its PRs have no size, said so and never "+0 -0"; GitHub's do.
describe('size on each platform', () => {
  it('@AC-F02-1.3 is unknown on Azure DevOps with its file count, never over the budget or in the fast path, and known on GitHub', async () => {
    const rig = await connect();
    const all = await rig.queue.select(who, { view: 'all', limit: '500' });
    const ado = all.items.filter((i) => i.source === 'ado');
    const gh = all.items.filter((i) => i.source === 'github');
    expect(ado.length).toBeGreaterThan(0);
    for (const i of ado) expect(i.size, i.prKey).toMatchObject({ added: 'unknown', deleted: 'unknown' });
    expect(ado.some((i) => i.size.files > 0)).toBe(true);
    for (const i of gh) expect(typeof i.size.added, i.prKey).toBe('number');
    for (const view of ['big', 'fast'] as const) expect((await rig.numbers(view)).filter((n) => n.startsWith('ado#')), view).toEqual([]);
    expect(all.views.find((v) => v.id === 'big')?.hint).toMatch(/not judged: their size is not known/);
  });
});
