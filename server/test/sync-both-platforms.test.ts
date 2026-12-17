/* eslint-disable @typescript-eslint/no-explicit-any */
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAdoConnector, createGithubConnector } from '../src/sections/connectors/index.js';
import {
  createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createSqliteSyncStateStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db,
} from '../src/sections/storage/index.js';
import { adoPlatform, createCycle, createPrCache, createSourcesService, githubPlatform } from '../src/sections/sync/index.js';

// F01 AC-F01-1.2: with both sources connected, one poll of each puts the open PRs of both platforms in one list, each with the
// platform it came from. The real connectors, the real cycle and the real cache run against the mock GitHub and the mock Azure
// DevOps; the list is the one read the queue makes (`cache.list`).

const OWNER = 'owner-1';
const T0 = Date.UTC(2026, 2, 2, 10);

let github: MockGithub;
let ado: MockAdo;
let db: Db;

beforeEach(async () => {
  const scenario = JSON.parse(JSON.stringify(loadScenario('default'))) as any;
  github = await createMockGithub({ scenario, logDestination: memoryDestination() });
  ado = await createMockAdo({ scenario, flavor: 'services', logDestination: memoryDestination() });
  db = openMemoryStorage();
});
afterEach(async () => {
  await github.close();
  await ado.close();
  db.close();
});

describe('both platforms in one list', () => {
  it('shows the open PRs of GitHub and Azure DevOps together, each with its platform, after one poll of each @AC-F01-1.2', async () => {
    let n = 0;
    const ulid = (): never => `ULID${String(++n).padStart(8, '0')}` as never;
    const registry = createUnitOfWork(db);
    registerStorageRepositories(registry, { now: () => T0, ulid, localDay: () => '2026-03-02' });
    const logs = createLoggerFactory({ destination: memoryDestination(), level: 'debug' });
    const connectors = { list: () => [createGithubConnector({ logs }), createAdoConnector({ logs })] };
    const credentials = { tokenSource: (src: { sourceId: string }) => ({ getToken: () => Promise.resolve(new Secret(src.sourceId.startsWith('ado:') ? 'mock-ado-pat-tomas' : 'mock-token-priya')) }) };
    const sources = createSqliteSourceStore({ db });
    const identities = createSqliteSourceIdentityStore({ db });
    const service = createSourcesService({ stores: { sources, identities }, unitOfWork: registry.forSection('sync'), connectors, platforms: [githubPlatform, adoPlatform], credentials, ownerId: OWNER, now: () => T0 });
    const cache = createPrCache({ unitOfWork: registry.unitOfWork(), stores: { pullRequests: createSqlitePullRequestStore({ db, now: () => T0 }), involvement: createSqliteInvolvementStore({ db }) }, now: () => T0 });
    const cycle = createCycle({
      stores: { sources, identities, state: createSqliteSyncStateStore({ db }) }, unitOfWork: registry.unitOfWork(), cache, connectors, credentials,
      excluded: () => Promise.resolve(false), reservePercent: () => Promise.resolve(5), now: () => T0, ulid,
    });
    const gh = (await service.add({ platform: 'github', edition: 'ghes', url: await github.listen(0) })).source;
    const az = (await service.add({ platform: 'ado', edition: 'ado-services', url: `${await ado.listen(0)}/contoso` })).source;

    for (const id of [gh.id, az.id]) expect((await cycle.run(id, { trigger: 'manual', signal: new AbortController().signal })).state).toBe('ok');

    // One read, both platforms.
    const list = await cache.list({ state: 'open' });
    const platformOf = new Map([[gh.id, gh.platform], [az.id, az.platform]]);
    const byPlatform = (platform: string) => list.filter((p) => platformOf.get(p.sourceId) === platform);
    const openGithub = github.world.repos.flatMap((r) => r.prs).filter((p) => p.state === 'open').length;
    expect(byPlatform('github')).toHaveLength(openGithub);
    expect(byPlatform('ado').length).toBeGreaterThan(0);
    expect(list).toHaveLength(byPlatform('github').length + byPlatform('ado').length);
    // Each row says where it came from and cannot be mistaken for the other platform's.
    expect(byPlatform('github').every((p) => p.prKey.startsWith('gh:'))).toBe(true);
    expect(byPlatform('ado').every((p) => p.prKey.startsWith('ado:'))).toBe(true);
    expect(new Set(list.map((p) => p.prKey)).size).toBe(list.length);
    expect(list.every((p) => p.title !== '' && p.repo !== '' && p.state === 'open')).toBe(true);
    // Reading changes nothing on either platform.
    expect(github.writeLog.list()).toEqual([]);
    expect(ado.writeLog.list()).toEqual([]);
  });
});
