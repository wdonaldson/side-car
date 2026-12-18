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

// F04 T013 (AC-F04-3.1): the risk tier and the rule that set it, over both mock platforms through the real connectors, the real cache and the engine: the same five PRs
// (`mocks/scenarios/risk-tiers.json`) on GitHub and on Azure DevOps. The cases the provider's own tests hold on fakes (a repo override, a rule that could not be judged) stay there.

const OWNER = 'owner-1';
const principal: Principal = { id: OWNER as Ulid, kind: 'local' };
const T0 = Date.UTC(2026, 2, 2, 10);
let github: MockGithub;
let ado: MockAdo;
let db: Db;

beforeEach(async () => {
  const s: any = JSON.parse(JSON.stringify(loadScenario('risk-tiers')));
  github = await createMockGithub({ scenario: s, logDestination: memoryDestination() });
  ado = await createMockAdo({ scenario: s, flavor: 'services', logDestination: memoryDestination() });
  db = openMemoryStorage();
});
afterEach(async () => {
  await github.close();
  await ado.close();
  db.close();
});

describe('@AC-F04-3.1 the risk tier and its rule, over both mock platforms', () => {
  it('sets the tier from the highest matching rule, with a changed path that matches, for the same five PRs on GitHub and on Azure DevOps', async () => {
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

    // The facts of each risk-lab PR after a real sync of both mocks, a rule is read from the built-in pack at the repo's scope, and the facts come from the engine.
    const risk = new Map<string, { tier: unknown; rule: unknown; path: unknown }>();
    for (const p of cached.filter((c) => c.scopeKey.endsWith('/risk-lab'))) {
      const s = await engine.buildSnapshot(p.prKey, principal, { level: 'repo', key: p.scopeKey } as ScopeRef, now);
      const platform = p.sourceId === ghId ? 'github' : 'ado';
      const detail = (await cache.get(p.prKey))?.detail;
      risk.set(`${platform}:${detail?.title ?? ''}`, { tier: s.get('risk.tier'), rule: s.get('risk.ruleMatched'), path: s.get('risk.matchedPath') });
    }
    for (const platform of ['github', 'ado']) {
      const of = (title: string) => risk.get(`${platform}:${title}`);
      // A sensitive path sets high, and the path is a changed one that matches.
      expect(of('Rotate the token signing key'), platform).toEqual({ tier: 'high', rule: 'risk.high', path: 'src/auth/token.ts' });
      // Only docs: low. Only source: medium.
      expect(of('Fix a typo in the guide'), platform).toMatchObject({ tier: 'low', rule: 'risk.low' });
      expect(of('Tidy the app module'), platform).toMatchObject({ tier: 'medium', rule: 'risk.medium' });
      // Overlapping rules (the docs rule would give low, the payments rule high): the highest wins whatever the order, and its path is the sensitive one.
      expect(of('Document the ledger and touch its code'), platform).toEqual({ tier: 'high', rule: 'risk.high', path: 'src/payments/ledger.ts' });
      // A file moved out of a sensitive path is still high, and the path named is the one it left.
      expect(of('Move the token helper out of auth'), platform).toEqual({ tier: 'high', rule: 'risk.high', path: 'src/auth/token.ts' });
    }
    expect(risk.size).toBe(10);
  }, 60_000);
});
