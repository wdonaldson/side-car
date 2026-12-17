import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createFixedClock as adoClock, createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { createFixedClock as githubClock, createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAdoConnector, createGithubConnector } from '../src/sections/connectors/index.js';
import { createIdentityBuilder } from '../src/sections/directory/index.js';
import {
  createSqliteDirectoryStore, createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createSqliteSyncStateStore,
  createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db,
} from '../src/sections/storage/index.js';
import { adoPlatform, createCycle, createIdentityCapture, createIdentityReader, createPrCache, createSourcesService, githubPlatform } from '../src/sections/sync/index.js';

// F01 T027 (AC-F01-6.1): a connected source's sync records who the user is there and the groups they belong to, and the
// directory turns that into accounts, "me" and teams. Both mock platforms, the real connectors, the real cycle and tables.

const OWNER = 'owner-1';
const T0 = Date.UTC(2026, 2, 2, 10);

let github: MockGithub;
let ado: MockAdo;
let db: Db;
let ghId = '';
let adoId = '';
let now = T0;
let build: ReturnType<typeof createIdentityBuilder>;
let cycle: ReturnType<typeof createCycle>;
let sources: ReturnType<typeof createSourcesService>;
let credentialFor: (sourceId: string) => string;

beforeEach(async () => {
  now = T0;
  let counter = 0;
  const ulid = (): never => `ULID${String(++counter).padStart(8, '0')}` as never;
  const scenario = JSON.parse(JSON.stringify(loadScenario('default')));
  github = await createMockGithub({ scenario, clock: githubClock(T0), logDestination: memoryDestination() });
  const ghUrl = await github.listen(0);
  ado = await createMockAdo({ scenario, flavor: 'services', clock: adoClock(T0), logDestination: memoryDestination() });
  const adoUrl = await ado.listen(0);
  db = openMemoryStorage();
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: () => now, ulid, localDay: () => '2026-03-02' });
  const logs = createLoggerFactory({ destination: memoryDestination(), level: 'debug' });
  const connectors = { list: () => [createGithubConnector({ logs }), createAdoConnector({ logs })] };
  credentialFor = (sourceId) => (sourceId.startsWith('ado:') ? 'mock-ado-pat-tomas' : 'mock-token-priya');
  const credentials = { tokenSource: (src: { sourceId: string }) => ({ getToken: () => Promise.resolve(new Secret(credentialFor(src.sourceId))) }) };
  const sourceStore = createSqliteSourceStore({ db });
  const identities = createSqliteSourceIdentityStore({ db });
  sources = createSourcesService({ stores: { sources: sourceStore, identities }, unitOfWork: registry.forSection('sync'), connectors, platforms: [githubPlatform, adoPlatform], credentials, ownerId: OWNER, now: () => now });
  const cache = createPrCache({ unitOfWork: registry.unitOfWork(), stores: { pullRequests: createSqlitePullRequestStore({ db, now: () => now }), involvement: createSqliteInvolvementStore({ db }) }, now: () => now });
  cycle = createCycle({
    stores: { sources: sourceStore, identities, state: createSqliteSyncStateStore({ db }) },
    unitOfWork: registry.unitOfWork(), cache, connectors, credentials,
    excluded: () => Promise.resolve(false), reservePercent: () => Promise.resolve(10), now: () => now, ulid,
    identity: createIdentityCapture({ stores: { identities }, now: () => now }),
  });
  build = createIdentityBuilder({
    store: createSqliteDirectoryStore(db), reader: createIdentityReader({ stores: { sources: sourceStore, identities } }), ownerId: OWNER, ulid,
  });
  ghId = (await sources.add({ platform: 'github', edition: 'ghes', url: ghUrl })).source.id;
  adoId = (await sources.add({ platform: 'ado', edition: 'ado-services', url: `${adoUrl}/contoso` })).source.id;
});
afterEach(async () => {
  await github.close();
  await ado.close();
  db.close();
});

const sync = async (sourceId: string): Promise<void> => {
  const result = await cycle.run(sourceId, { trigger: 'scheduled', signal: new AbortController().signal });
  expect(result.state).toBe('ok');
};

describe('identity and groups per source', () => {
  it('records who I am on each source and the teams I belong to, after a sync @AC-F01-6.1', async () => {
    await sync(ghId);
    await sync(adoId);
    const store = createSqliteDirectoryStore(db);
    expect((await build.refresh()).accounts).toBe(2);

    const accounts = await store.accounts(OWNER);
    const gh = accounts.find((a) => a.sourceId === ghId);
    const az = accounts.find((a) => a.sourceId === adoId);
    expect(gh).toMatchObject({ login: 'priya-raman', kind: 'person', isMeFor: OWNER, displayName: 'Priya Raman' });
    expect(az).toMatchObject({ kind: 'person', isMeFor: OWNER });
    expect(gh?.platformUserId).toMatch(/\S/);
    expect(az?.platformUserId).toMatch(/\S/);

    const teams = await store.teams(OWNER);
    expect(teams.filter((t) => t.sourceId === ghId).map((t) => t.name)).toEqual(expect.arrayContaining(['contoso/web', 'contoso/billing']));
    // Priya is in Web on GitHub and in Billing Platform's default team on Azure DevOps; Tomas (the Azure DevOps credential) is in Billing.
    expect((await store.teamsOf(ghId, gh?.platformUserId ?? '')).map((t) => t.name)).toEqual(['contoso/web']);
    expect((await store.teamsOf(adoId, az?.platformUserId ?? '')).map((t) => t.name)).toEqual(expect.arrayContaining([expect.stringContaining('Billing Platform Team')]));
  });

  it('is the same after another sync, with the teams listed again @AC-F01-6.1', async () => {
    await sync(ghId);
    const store = createSqliteDirectoryStore(db);
    await build.refresh();
    const before = await store.teams(OWNER);
    now += 2 * 60 * 60_000; // past the hour after which the groups are listed again
    await sync(ghId);
    await build.refresh();
    expect(await store.teams(OWNER)).toEqual(before);
    expect((await store.accounts(OWNER)).filter((a) => a.sourceId === ghId)).toHaveLength(1);
  });
});
