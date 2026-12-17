import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Secret, createLoggerFactory } from '@prdash/core';
import { LIVE_KEY_CRITERIA, LIVE_KEY_DIRECTORY, LOOPBACK_HOST } from '@prdash/shared';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { readScenarioFile } from '@prdash/mock-engine';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { createAdoConnector, createGithubConnector } from '../sections/connectors/index.js';
import type { Principal, SettingsResolver, Ulid } from '@prdash/contracts';
import { createCredentialsService, credentialLiveKeys, createFakeKeychain, createRunTool, installAskpass, type CredentialHandlerDeps } from '../sections/credentials/index.js';
import type { LiveDeps } from '../sections/service/index.js';
import { createSqliteCredentialStore, createUlids, createSqliteDirectoryStore, createSqliteSettingsStore, createSqliteEventLog, createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createSqliteSyncStateStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type JobQueueAdmin } from '../sections/storage/index.js';
import { createCriteria, loadBuiltinPack, registerCriteriaSettings, type Criteria, type CriteriaHandlerDeps } from '../sections/criteria/index.js';
import { focusKeysFor, registerFocusSettings } from '../sections/focus/index.js';
import { GLOBAL, createSettings, createSettingsRegistry } from '../sections/settings/index.js';
import { createIdentityBuilder, createLinkingService } from '../sections/directory/index.js';
import type { DirectoryHandlerDeps } from '../sections/directory/index.js';
import { POLL_KIND, SYNC_KEYS, createExclusions, createScopeNodeTree, createIdentityReader, registerSyncSettings, adoPlatform, createCycle, createPrCache, createSourcesService, githubPlatform, liveKeysFor, type PollPayload, type Exclusions, type SourcesService, type SyncHandlerDeps } from '../sections/sync/index.js';

/**
 * The Sources service for the development server and the e2e run: an in-memory database, the real GitHub and Azure DevOps
 * connectors, and the mock platforms (ADR-0022), which are started here unless `npm run dev:mock` already did and handed over
 * their URLs. Credentials are the mock platforms' fake tokens, chosen by platform; no real token is ever read or accepted. The
 * real service gets a credentials section instead (F12).
 */
export interface DevSources {
  service: SourcesService;
  /** What each node's Exclude button shows and does: the `sync.excluded` setting. */
  exclusions: Exclusions;
  /** Sync status and Sync now, and the live channel, on the same database: a poll runs in this process, at once, when asked. */
  sync: SyncHandlerDeps;
  live: LiveDeps;
  /** Who I am on each source and who is one person: refreshed from the identities each time it is read, since no worker runs here. */
  directory: DirectoryHandlerDeps;
  /** The criteria routes (F17): the built-in pack, saved overrides in the in-memory database, history, Activity and events. */
  criteria: CriteriaHandlerDeps;
  /** The criteria service and engine behind those routes, and the settings resolver: Focus reads the `focus.*` view criteria through them. */
  criteriaParts: Pick<Criteria, 'service' | 'engine'>;
  settings: SettingsResolver;
  /** The credential routes: references kept in the in-memory database, a fake keychain and no tools, so the panel can be used without touching the machine. */
  credentials: CredentialHandlerDeps;
  /** Where the mock platforms are, for the add flow: type these. */
  urls: { github: string; ado: string };
  close(): Promise<void>;
}

const MOCK_GITHUB_TOKEN = 'mock-token-priya';
const MOCK_ADO_TOKEN = 'mock-ado-pat-tomas';

async function listen(mock: { listen(o: { host: typeof LOOPBACK_HOST; port: number }): Promise<string> }, port: number): Promise<string> {
  try {
    return await mock.listen({ host: LOOPBACK_HOST, port });
  } catch {
    return mock.listen({ host: LOOPBACK_HOST, port: 0 }); // the port was taken: any free one
  }
}

export async function createDevSources(env: NodeJS.ProcessEnv, appPort: number): Promise<DevSources> {
  const started: { close(): Promise<void> }[] = [];
  let github = env['PRDASH_MOCK_GITHUB_URL'];
  let ado = env['PRDASH_MOCK_ADO_URL'];
  if (github === undefined || ado === undefined) {
    const scenario = readScenarioFile();
    if (github === undefined) {
      const mock: MockGithub = await createMockGithub({ scenario });
      started.push(mock);
      github = await listen(mock, appPort + 1);
    }
    if (ado === undefined) {
      const mock: MockAdo = await createMockAdo({ scenario });
      started.push(mock);
      ado = await listen(mock, appPort + 2);
    }
  }

  const db = openMemoryStorage();
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: Date.now, ulid: () => `DEV${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}` as never, localDay: () => new Date().toISOString().slice(0, 10) });
  const logs = createLoggerFactory({ destination: { write: () => undefined } });
  const now = Date.now;
  let counter = 0;
  const ulid = (): Ulid => `DEV${now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 8)}`.toUpperCase() as Ulid;
  const credentials = { tokenSource: (src: { sourceId: string }) => ({ getToken: () => Promise.resolve(new Secret(src.sourceId.startsWith('ado:') ? MOCK_ADO_TOKEN : MOCK_GITHUB_TOKEN)) }) };
  const connectors = { list: () => [createGithubConnector({ logs }), createAdoConnector({ logs })] };
  // `sync.excluded` through the settings cascade, as in the real service: the buttons in the panel set it and the cycle reads it.
  const principal: Principal = { id: 'dev-owner' as Ulid, kind: 'local' };
  const settingKeys = createSettingsRegistry();
  registerSyncSettings(settingKeys);
  const builtin = loadBuiltinPack();
  registerCriteriaSettings(settingKeys, builtin);
  registerFocusSettings(settingKeys);
  const settings = createSettings({
    registry: settingKeys, store: createSqliteSettingsStore(db), tree: createScopeNodeTree({ sources: createSqliteSourceStore({ db }), ownerId: principal.id }),
    clock: { now, localDay: () => new Date().toISOString().slice(0, 10) }, ids: { ulid },
  });
  const exclusions = createExclusions({ settings, principal, sources: createSqliteSourceStore({ db }) });
  const credentialsService = createCredentialsService({
    store: createSqliteCredentialStore(db), ownerId: 'dev-owner', now, ulid: createUlids({ now }) as never, home: tmpdir(), run: createRunTool({ env: {} }),
    keychain: createFakeKeychain([]), askpassPath: () => installAskpass(join(tmpdir(), 'prdash-dev-askpass')),
  });
  const sourcesService = createSourcesService({
    stores: { sources: createSqliteSourceStore({ db }), identities: createSqliteSourceIdentityStore({ db }) },
    unitOfWork: registry.forSection('sync'),
    connectors,
    platforms: [githubPlatform, adoPlatform],
    credentials,
    credentialTesting: credentialsService,
    excluded: async (scope) => (await settings.resolver.get<boolean>(SYNC_KEYS.excluded, scope, principal)).value,
    ownerId: 'dev-owner',
    now,
  });
  // The real worker says the directory changed when it rebuilds it (`directory.changed`). No worker here, so say so when the list of sources changes.
  const events = createSqliteEventLog({ db, now, ulid });
  const directoryChanged = (): Promise<unknown> => Promise.resolve(events.append([{ sourceId: 'directory', eventKey: `directory:${ulid()}`, kind: 'directory.changed', backfill: false, payload: {} }]));
  const service: SourcesService = {
    ...sourcesService,
    add: async (input) => { const added = await sourcesService.add(input); await directoryChanged(); return added; },
    rediscover: async (id) => { const found = await sourcesService.rediscover(id); await directoryChanged(); return found; },
    remove: async (id) => { await sourcesService.remove(id); await directoryChanged(); },
  };

  // Sync, in this process: no worker and no job queue here, so Sync now runs the poll itself, in the background, and the queue the
  // handlers see says whether one is running. The real service enqueues a job the worker leases (T018).
  const stores = { sources: createSqliteSourceStore({ db }), identities: createSqliteSourceIdentityStore({ db }), state: createSqliteSyncStateStore({ db }) };
  const cycle = createCycle({
    stores, unitOfWork: registry.unitOfWork(), connectors, credentials,
    cache: createPrCache({ unitOfWork: registry.unitOfWork(), stores: { pullRequests: createSqlitePullRequestStore({ db, now }), involvement: createSqliteInvolvementStore({ db }) }, now }),
    excluded: async (scope) => (await settings.resolver.get<boolean>(SYNC_KEYS.excluded, scope, principal)).value, reservePercent: () => Promise.resolve(5), fullRefreshEvery: async () => (await settings.resolver.get<number>(SYNC_KEYS.fullRefreshEvery, GLOBAL, principal)).value, now, ulid,
  });
  const running = new Map<string, number>();
  const aborter = new AbortController();
  const queue = {
    enqueue: (kind: string, _v: number, payload: unknown) => {
      const { sourceId } = payload as PollPayload;
      running.set(sourceId, now());
      void cycle.run(sourceId, { trigger: 'manual', signal: aborter.signal }).catch(() => undefined).finally(() => running.delete(sourceId));
      return Promise.resolve({ id: `dev-${kind}-${sourceId}`, created: true });
    },
    list: () => Promise.resolve([...running.keys()].map((sourceId) => ({ id: `dev-${sourceId}`, kind: POLL_KIND, state: 'running', payload: { sourceId, manual: true } }))),
  } as unknown as Pick<JobQueueAdmin, 'enqueue' | 'list'>;
  const sync: SyncHandlerDeps = { stores: { sources: stores.sources, state: stores.state }, queue, principal, intervalMs: () => Promise.resolve(5 * 60_000), now };
  const live: LiveDeps = { events, keysFor: (event) => [...(event.kind === 'directory.changed' ? [LIVE_KEY_DIRECTORY] : event.kind === 'criteria.changed' ? [LIVE_KEY_CRITERIA] : event.kind === 'credential.status.changed' ? credentialLiveKeys(event) : liveKeysFor(event)), ...focusKeysFor(event)], pollMs: 100 };
  const criteriaComposed = createCriteria({ unitOfWork: registry.unitOfWork(), resolver: settings.resolver, ids: { ulid }, clock: { now }, principal, builtin });
  const criteria = criteriaComposed.handlers;
  const directoryStore = createSqliteDirectoryStore(db);
  const reader = createIdentityReader({ stores: { sources: stores.sources, identities: stores.identities } });
  const builder = createIdentityBuilder({ store: directoryStore, reader, ownerId: principal.id, ulid });
  const linking = createLinkingService({ store: directoryStore, ownerId: principal.id, ulid, now });
  // The real service reads what the worker's `directory.refresh` job built. Here there is no worker: build it when it is read.
  const linkingAndRefresh = { ...linking, view: async () => { await builder.refresh(); await linking.autoLink(); return linking.view(); } };
  const directory: DirectoryHandlerDeps = {
    service: linkingAndRefresh,
    sources: async () => {
      const seen = await reader.read(principal.id);
      return (await stores.sources.list(principal.id)).map((s) => ({ id: s.id, name: s.displayName, platform: s.platform, groupsReadable: seen.find((i) => i.source.id === s.id)?.identity.groupsReadable ?? null }));
    },
  };
  return {
    service,
    exclusions,
    sync,
    live,
    directory,
    criteria,
    criteriaParts: { service: criteriaComposed.service, engine: criteriaComposed.engine },
    settings: settings.resolver,
    credentials: { service: credentialsService },
    urls: { github, ado: `${ado}/${adoOrgOf()}` },
    close: async () => {
      aborter.abort();
      await Promise.all(started.map((s) => s.close()));
      db.close();
    },
  };
}

/** The organisation the mock Azure DevOps serves: the scenario's, which is `contoso` in every shipped scenario. */
const adoOrgOf = (): string => {
  const scenario = readScenarioFile() as { ado?: { org?: string } };
  return scenario.ado?.org ?? 'contoso';
};
