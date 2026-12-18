/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Principal, ScopeRef, Ulid } from '@prdash/contracts';
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFactProviders } from '../src/fact-providers.js';
import { createAdoConnector, createGithubConnector } from '../src/sections/connectors/index.js';
import { createCriteria, createCriteriaEngine, loadBuiltinPack, registerCriteriaSettings } from '../src/sections/criteria/index.js';
import { createSettings, createSettingsRegistry, createMemoryScopeTree, GLOBAL } from '../src/sections/settings/index.js';
import {
  createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSettingsStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createSqliteSyncStateStore, createUnitOfWork, openMemoryStorage,
  registerStorageRepositories, type Db,
} from '../src/sections/storage/index.js';
import { adoPlatform, createCycle, createPrCache, createSourcesService, githubPlatform, type PrCache } from '../src/sections/sync/index.js';

// F04 T010 (FR-011): nothing in this feature posts, labels, assigns, comments or closes. A sync that reads commit trailers and assignees,
// a snapshot build that runs the detectors and the risk rules over every cached PR, and a rule edit send the platforms no write: the
// mocks' own write logs stay empty and every request that is not a GET is one of the reads the connectors make by POST.

const OWNER = 'owner-1';
const principal: Principal = { id: OWNER as Ulid, kind: 'local' };
const T0 = Date.UTC(2026, 2, 2, 10);
/** The reads a connector makes by POST: GitHub's GraphQL query, Azure DevOps's query endpoints. */
const READ_BY_POST = /\/graphql$|\/wiql$|\/pullrequestquery$|\/query$|\/workitemsbatch$|\/pullrequests\/query$/i;

let github: MockGithub;
let ado: MockAdo;
let db: Db;

beforeEach(async () => {
  const s: any = JSON.parse(JSON.stringify(loadScenario('default')));
  github = await createMockGithub({ scenario: s, logDestination: memoryDestination() });
  ado = await createMockAdo({ scenario: s, flavor: 'services', logDestination: memoryDestination() });
  db = openMemoryStorage();
});
afterEach(async () => {
  await github.close();
  await ado.close();
  db.close();
});

describe('@AC-F04-1.1 a sync, a snapshot build and a rule edit write nothing to a platform', () => {
  it('reads both platforms, builds every snapshot with the provenance and risk providers, edits a rule, and no write is sent', async () => {
    const ghUrl = await github.listen(0);
    const adoUrl = await ado.listen(0);
    let n = 0;
    const now = T0;
    const ulid = (): Ulid => `ULID${String(++n).padStart(20, '0')}` as Ulid;
    const registry = createUnitOfWork(db);
    registerStorageRepositories(registry, { now: () => now, ulid, localDay: () => '2026-03-02' });
    const logs = createLoggerFactory({ destination: memoryDestination() });
    const connectors = { list: () => [createGithubConnector({ logs }), createAdoConnector({ logs })] };
    const credentials = { tokenSource: (src: { sourceId: string }) => ({ getToken: () => Promise.resolve(new Secret(src.sourceId.startsWith('ado:') ? 'mock-ado-pat-tomas' : 'mock-token-priya')) }) };
    const sourceStore = createSqliteSourceStore({ db });
    const identities = createSqliteSourceIdentityStore({ db });
    const sources = createSourcesService({ stores: { sources: sourceStore, identities }, unitOfWork: registry.forSection('sync'), connectors, platforms: [githubPlatform, adoPlatform], credentials, ownerId: OWNER, now: () => now });
    const cache: PrCache = createPrCache({ unitOfWork: registry.unitOfWork(), stores: { pullRequests: createSqlitePullRequestStore({ db, now: () => now }), involvement: createSqliteInvolvementStore({ db }) }, now: () => now });
    const cycle = createCycle({
      stores: { sources: sourceStore, identities, state: createSqliteSyncStateStore({ db }) }, unitOfWork: registry.unitOfWork(), cache, connectors, credentials,
      excluded: () => Promise.resolve(false), reservePercent: () => Promise.resolve(10), now: () => now, ulid,
    });
    const ghId = (await sources.add({ platform: 'github', edition: 'ghes', url: ghUrl })).source.id;
    const adoId = (await sources.add({ platform: 'ado', edition: 'ado-services', url: `${adoUrl}/contoso` })).source.id;
    for (const id of [ghId, adoId]) expect(await cycle.run(id, { trigger: 'scheduled', signal: new AbortController().signal })).toMatchObject({ state: 'ok' });
    const cached = await cache.list();
    expect(cached.length).toBeGreaterThan(0);

    // The criteria in force, through the real settings resolver over the repos the sync found.
    const tree = createMemoryScopeTree();
    for (const id of [ghId, adoId]) tree.add({ level: 'source', key: id } as ScopeRef, GLOBAL);
    for (const p of cached) tree.add({ level: 'repo', key: p.scopeKey } as ScopeRef, { level: 'source', key: p.sourceId } as ScopeRef);
    const keys = createSettingsRegistry();
    const builtin = loadBuiltinPack();
    registerCriteriaSettings(keys, builtin);
    const settings = createSettings({ registry: keys, store: createSqliteSettingsStore(db), tree, clock: { now: () => now, localDay: () => '2026-03-02' }, ids: { ulid } });
    const holder: { criteria?: ReturnType<typeof createCriteria> } = {};
    const providers = createFactProviders({
      prs: cache,
      blobReader: () => undefined,
      belowReserve: () => false,
      criteria: async (scope, who) => (await holder.criteria?.service.list(scope, who))?.map((r) => r.criterion) ?? [],
    });
    holder.criteria = createCriteria({ unitOfWork: registry.unitOfWork(), resolver: settings.resolver, ids: { ulid }, clock: { now: () => now }, principal, builtin, providers });
    const engine = createCriteriaEngine({ providers });

    // A snapshot of every cached PR: the detectors and the risk rules run over each.
    const types = new Set<unknown>();
    for (const p of cached) {
      const s = await engine.buildSnapshot(p.prKey, principal, { level: 'repo', key: p.scopeKey } as ScopeRef, now);
      types.add(s.get('author.type'));
    }
    // The providers ran: the mocks' people are known accounts, so at least some PRs are told apart.
    expect([...types].some((t) => t === 'human' || t === 'bot' || t === 'agent')).toBe(true);

    // A rule edit: turn one detector off at Global, which changes what the next snapshot says and writes to no platform.
    const listed = await holder.criteria.service.list(GLOBAL, principal);
    const detector = listed.find((r) => r.criterion.kind === 'agent-detector' && r.criterion.enabled);
    expect(detector).toBeDefined();
    const saved = await holder.criteria.service.disable({ criterionId: (detector as { criterion: { id: string } }).criterion.id, scope: GLOBAL, fromVersion: 0 }, principal);
    expect(saved).toMatchObject({ ok: true });

    for (const [name, mock] of [['GitHub', github], ['Azure DevOps', ado]] as const) {
      expect(mock.writeLog.list(), `${name} was sent a write`).toEqual([]);
      const posts = mock.requestLog.list().filter((r) => r.method !== 'GET');
      for (const r of posts) {
        expect(r.method, `${name} ${r.path}`).toBe('POST');
        expect(r.path, `${name} ${r.method} ${r.path} is not a read`).toMatch(READ_BY_POST);
        expect(r.graphql?.query ?? '', `${name} sent a mutation`).not.toMatch(/\bmutation\b/);
      }
      expect(mock.requestLog.list().length, `${name} was read`).toBeGreaterThan(0);
    }
  }, 60_000);
});
