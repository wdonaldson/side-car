import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIVE_KEY_CRITERIA, LIVE_KEY_DIRECTORY } from '@prdash/shared';
import { createFocusService, credentialAlerts, focusHandlers, focusKeysFor, readFocusSettings } from './sections/focus/index.js';
import { isPaused } from './sections/service/index.js';
import type { SampleDeps } from './sections/sample/index.js';
import type { ConnectorReads, PrKey, Principal, ScopeRef, SettingsRegistry, SourceConnector, Ulid } from '@prdash/contracts';
import type { LoggerFactory } from '@prdash/core';
import type { AppOptions } from './app.js';
import { localDay } from './worker-handlers.js';
import { composeCredentials, type CredentialsWiring } from './credentials-wiring.js';
import { GLOBAL, createSettings, createTimeModel } from './sections/settings/index.js';
import { createCriteria, type Criteria, type Engine } from './sections/criteria/index.js';
import { createFactProviders } from './fact-providers.js';
import { createCriteriaMemo } from './sections/facts/index.js';
import { createCriteriaEngine } from './sections/criteria/index.js';
import { createSourceCredentials, credentialLiveKeys } from './sections/credentials/index.js';
import { createActivity, createHistory, historyHandlers, localInteractionsFrom } from './sections/activity/index.js';
import { createLinkingService, createPersonOf } from './sections/directory/index.js';
import { createCacheQueuePort, createCriteriaMatcher, createEngineFacts, createQueue, criteriaByRepo, createViewSetFactory, queueHandlers, RANKING_KEYS, readRankingSettings, showDraftsOf, sizeBudgetFor } from './sections/ranking/index.js';
import { adoPlatform, belowReserve, scopeKeyOf, createExclusions, createPrCache, createSourcesService, createVisibleClosedPrs, createVisiblePrs, githubPlatform, SYNC_DEFAULTS, SYNC_KEYS, createIdentityReader, createScopeNodeTree, liveKeysFor } from './sections/sync/index.js';
import { createJobQueue, createSqliteActivityStore, createSqliteClosedPrStore, createSqliteDirectoryStore, createSqliteEventLog, createSqliteFocusStateStore, createSqliteInteractionStore, createSqliteInvolvementStore, createSqliteJobStore, createSqlitePullRequestStore, createSqliteSettingsStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createSqliteSyncStateStore, createUlids, createUnitOfWork, readPrincipalId, registerStorageRepositories, type Db } from './sections/storage/index.js';

/**
 * The service's composition root for what it serves from the database (ADR-0008): the sync status, Sync now and the live
 * channel. The service only reads the database and enqueues jobs; the worker does the polling. Credentials are the one thing it
 * holds, as references: the credentials routes and the sources routes (add, rediscover, remove) read a token at the moment of use
 * through the credentials section and keep none (ADR-0005). The worker builds its own token source from the same database (T014).
 */
export interface ServiceWiring extends Omit<CredentialsWiring, 'now'> {
  /** The registered settings keys (`registrations.ts`): the status reads `sync.intervalMinutes` to say when a source is stale. */
  settingKeys: SettingsRegistry;
  now: () => number;
  /** The registered connectors (`registrations.ts`): adding a source reads its identity and tree through the one for its platform. Default: none registered. */
  connectors?: { list(): readonly SourceConnector[] };
}

export type ServiceParts = Pick<AppOptions, 'sync' | 'live' | 'directory' | 'criteria' | 'sources' | 'credentials' | 'queue' | 'history' | 'focus' | 'sample'>;

/** What the service mounts, and the criteria engine it composed: nothing in the app reads the engine yet (the queue's views do in T015), so a test reaches it here. */
export type ServiceComposed = ServiceParts & { engine: Engine };

export function serviceCompose(wiring: ServiceWiring): (ctx: { db: Db; ulid: () => Ulid; principal: Principal; dataDir: string; logs: LoggerFactory }) => ServiceComposed {
  const { now } = wiring;
  return ({ db, ulid, principal, dataDir, logs }) => {
    const sources = createSqliteSourceStore({ db });
    const clock = { now, localDay: (at: number = now()): string => localDay(at) };
    const activity = createActivity({ store: createSqliteActivityStore(db), clock, ids: { ulid } });
    const settingsLog = logs.log('prdash:settings:activity');
    const settings = createSettings({
      registry: wiring.settingKeys,
      store: createSqliteSettingsStore(db),
      tree: createScopeNodeTree({ sources, ownerId: principal.id }),
      clock,
      ids: { ulid },
      // A change in Settings is a user action: it goes to the Activity log (kind `settings`; a secret-named key's values are redacted there).
      onChange: (c) => {
        activity.recorder.record(c.who, { kind: 'settings', key: c.key, scope: c.scope.key, from: c.from, to: c.to }).catch(() => settingsLog.warn('settings.activity-failed', { key: c.key }));
      },
    });
    const registry = createUnitOfWork(db);
    registerStorageRepositories(registry, { now, ulid, localDay });
    const credentials = composeCredentials(wiring, { db, ulid, principal, dataDir, logs });
    const cache = createPrCache({ unitOfWork: registry.unitOfWork(), stores: { pullRequests: createSqlitePullRequestStore({ db, now }), involvement: createSqliteInvolvementStore({ db }) }, now });
    const excluded = async (scope: ScopeRef): Promise<boolean> => (await settings.resolver.get<boolean>(SYNC_KEYS.excluded, scope, principal)).value;
    const prs = createVisiblePrs({ cache, excluded });
    // The criteria engine with the fact providers of the sections built so far (F17 T040): the file facts and the content check, over the
    // cache through the exclusion filter, reading a manifest or CI blob through the source's own connector and the credentials section's
    // token source, inside the rate reserve the user kept. Reads are kept per source: the token is read at the moment of use, never held.
    const sourceCredentials = createSourceCredentials(credentials);
    const connectors = wiring.connectors ?? { list: () => [] };
    const reads = new Map<string, { credentialId: string; reads: ConnectorReads }>();
    let reservePercent: number = SYNC_DEFAULTS.rateReservePercent;
    const blobReader = async (sourceId: string): Promise<ConnectorReads | undefined> => {
      reservePercent = (await settings.resolver.get<number>(SYNC_KEYS.rateReservePercent, GLOBAL, principal)).value;
      // Kept by the credential in force: replaced or removed in Settings, the next read builds new reads from the new one, never the old.
      const credential = await credentials.find(sourceId, 'api');
      if (credential === undefined) {
        reads.delete(sourceId);
        return undefined;
      }
      const had = reads.get(sourceId);
      if (had !== undefined && had.credentialId === credential.id) return had.reads;
      const source = (await sources.list(principal.id)).find((s) => s.id === sourceId);
      const connector = source === undefined ? undefined : connectors.list().find((c) => c.platform === source.platform);
      if (source === undefined || connector === undefined) return undefined;
      const ref = { sourceId, baseUrl: source.baseUrl, edition: source.edition };
      const tokens = await sourceCredentials.tokenSource(ref);
      if (tokens === undefined) return undefined;
      const made = connector.create(ref, tokens).reads;
      reads.set(sourceId, { credentialId: credential.id, reads: made });
      return made;
    };
    const directoryStore = createSqliteDirectoryStore(db);
    // `facts.provenance` reads the criteria service, which is built with the providers: it is looked up when a PR is read, not when composed.
    const criteriaRef: { current?: Criteria } = {};
    // Kept briefly and let go when a criterion changes: Focus and the queue judge many PRs, each of which asks for the criteria in force.
    const criteriaMemo = createCriteriaMemo({ source: async (scope, who) => (await criteriaRef.current?.service.list(scope, who))?.map((r) => r.criterion) ?? [] });
    // A linked account is the directory's person: what the user confirmed in Settings, read when a PR is.
    const personOf = createPersonOf({ store: directoryStore, ownerId: principal.id });
    const providers = createFactProviders({ prs, blobReader, belowReserve: (budget) => belowReserve(budget, reservePercent), criteria: criteriaMemo.list, personOf });
    // What the criteria in force were when the queue last read a PR's facts: a change lets the kept answers go (F04 T014).
    let criteriaVersion = 0;
    const criteria = createCriteria({
      unitOfWork: registry.unitOfWork(),
      resolver: settings.resolver,
      ids: { ulid },
      clock: { now },
      principal,
      providers,
      onChange: () => {
        criteriaMemo.clear();
        criteriaVersion += 1;
      },
    });
    criteriaRef.current = criteria;
    const sourcesService = createSourcesService({
      stores: { sources, identities: createSqliteSourceIdentityStore({ db }) },
      unitOfWork: registry.forSection('sync'),
      connectors,
      platforms: [githubPlatform, adoPlatform],
      credentials: sourceCredentials,
      credentialTesting: credentials,
      excluded: async (scope) => (await settings.resolver.get<boolean>(SYNC_KEYS.excluded, scope, principal)).value,
      ownerId: principal.id,
      now,
      log: logs.log('prdash:sync:sources'),
    });
    // The queue reads the PR cache the worker keeps, through the exclusion filter, as the person signed in on each source (F02 T020).
    const identities = createIdentityReader({ stores: { sources, identities: createSqliteSourceIdentityStore({ db }) } });
    // The queue's own engine: the same providers over the same cache, but a list of PRs must not read file contents from a platform,
    // so the content check has no reader here and says unknown for a PR that changes a manifest or CI configuration (as it always did).
    const queuePort = createCacheQueuePort({
      prs,
      sources,
      identities,
      engineFacts: createEngineFacts({
        engine: (cache) => createCriteriaEngine({ providers: createFactProviders({ prs: cache, blobReader: () => undefined, belowReserve: () => false, criteria: criteriaMemo.list, personOf }) }),
        prs,
        now,
        version: () => criteriaVersion,
        ruleName: async (who, scopeKey, id) => {
          const rule = (await criteriaMemo.list({ level: 'repo', key: scopeKey }, who)).find((c) => c.id === id)?.then?.['rule'];
          return typeof rule === 'string' ? rule : undefined;
        },
        personName: async (id) => (await directoryStore.person(id))?.displayName,
      }),
      sizeBudgetFor: (who, scopeKey) => sizeBudgetFor(settings.resolver, who, { level: 'repo', key: scopeKey }),
      defaultP75Hours: async (who) => (await readRankingSettings(settings.resolver, who)).defaultP75Hours,
      workingWindow: async (who) => (await createTimeModel(settings).activeWindow(GLOBAL, who)).window,
      now,
    });
    const viewsFor = createViewSetFactory({
      engine: criteria.engine,
      now,
      // What the views found is kept so the criteria panel can say a criterion has matched nothing for 30 days (F17 T019); a failed write is not the read's failure.
      observe: (who, results) => void criteria.service.observe({ scope: GLOBAL, results }, who).catch(() => undefined),
    });
    // The criteria editor's preview and explain judge a criterion over the same PRs with the same facts as the queue's views (F17 T024).
    const matcher = createCriteriaMatcher({
      engine: criteria.engine,
      now,
      port: queuePort,
      inForce: async (who, scope) => (await criteria.service.list(scope, who)).map((r) => r.criterion),
      showDrafts: (who) => showDraftsOf(settings.resolver, who),
    });
    const queue = createQueue({
      port: queuePort,
      settings: (who) => readRankingSettings(settings.resolver, who),
      // The queue's views are the `view` criteria in force at Global, decided by the engine (F17 T015).
      // A repository with an override of its own (F17 T022) is judged by the criteria in force there; every other PR by Global's.
      views: async (who, records) => viewsFor(who, (await criteria.service.list(GLOBAL, who)).map((r) => r.criterion), await criteriaByRepo(criteria.service, who, records.map((r) => r.prKey))),
    });
    // Focus reads the same candidates as the queue, through the same draft setting, and the criteria in force at each PR's repository.
    const focus = createFocusService({
      candidates: queuePort,
      showDrafts: (who) => showDraftsOf(settings.resolver, who),
      criteria: criteria.service,
      engine: criteria.engine,
      scopeOf: (prKey) => ({ level: 'repo', key: scopeKeyOf(prKey as PrKey) }),
      state: createSqliteFocusStateStore(db),
      settings: (who) => readFocusSettings(settings.resolver, who),
      now,
      alerts: credentialAlerts(credentials),
    });
    // History reads the real closed-PR, Activity and interaction stores: an empty state until something closes, never the fixture.
    const history = createHistory({
      closed: createVisibleClosedPrs({ closed: createSqliteClosedPrStore(db), excluded }),
      activity: activity.query,
      local: localInteractionsFrom(createSqliteInteractionStore(db)),
      clock,
    });
    // Sample data (F18 story 8, ADR-0024): the same composition again over a second, in-memory database, with no connectors, so the
    // real queue, Focus and History run over made-up PRs. The only thing it reads of the real data is whether a source exists. The
    // data folder it is given does not exist and is never created: nothing here writes to disk.
    const sample: SampleDeps = {
      hasSources: async () => (await sources.list(principal.id)).length > 0,
      now,
      logs,
      build: (world) => {
        const c = serviceCompose({ ...wiring, connectors: { list: () => [] }, now: world.now })({
          db: world.db, ulid: createUlids({ now: world.now }), principal: { id: readPrincipalId(world.db), kind: 'local' }, dataDir: join(tmpdir(), `prdash-sample-${process.pid}`), logs,
        }) as Required<Pick<ServiceParts, 'queue' | 'history' | 'focus'>>; // this composition always builds all three
        return [...queueHandlers(c.queue), ...focusHandlers(c.focus), ...historyHandlers(c.history)];
      },
    };
    return {
      sample,
      engine: criteria.engine,
      queue: {
        queue,
        principal,
        logs,
        drafts: {
          get: (who) => showDraftsOf(settings.resolver, who),
          set: (who, show) => settings.set(RANKING_KEYS.showDrafts, GLOBAL, show, who),
        },
      },
      history: { history, principal },
      focus: { service: focus, principal, logs },
      credentials: { service: credentials },
      sources: { sources: sourcesService, exclusions: createExclusions({ settings, principal, sources }) },
      sync: {
        stores: { sources, state: createSqliteSyncStateStore({ db }) },
        queue: createJobQueue({ store: createSqliteJobStore(db), now, ulid }),
        principal,
        paused: () => isPaused(dataDir),
        openPrs: async () => (await prs.list({ state: 'open' })).length,
        intervalMs: async () => (await settings.resolver.get<number>(SYNC_KEYS.intervalMinutes, GLOBAL, principal)).value * 60_000 || SYNC_DEFAULTS.intervalMinutes * 60_000,
        now,
      },
      live: { events: createSqliteEventLog({ db, now, ulid }), keysFor: (event) => [...(event.kind === 'directory.changed' ? [LIVE_KEY_DIRECTORY] : event.kind === 'criteria.changed' ? [LIVE_KEY_CRITERIA] : event.kind === 'credential.status.changed' ? credentialLiveKeys(event) : liveKeysFor(event)), ...focusKeysFor(event)] },
      criteria: { ...criteria.handlers, matcher },
      directory: {
        service: createLinkingService({ store: directoryStore, ownerId: principal.id, ulid, now }),
        sources: async () => {
          const identities = await createIdentityReader({ stores: { sources, identities: createSqliteSourceIdentityStore({ db }) } }).read(principal.id);
          const groups = new Map(identities.map((i) => [i.source.id, i.identity.groupsReadable]));
          return (await sources.list(principal.id)).map((s) => ({ id: s.id, name: s.displayName, platform: s.platform, groupsReadable: groups.get(s.id) ?? null }));
        },
      },
    };
  };
}
