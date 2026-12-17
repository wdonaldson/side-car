import { LIVE_KEY_CRITERIA, LIVE_KEY_DIRECTORY } from '@prdash/shared';
import type { Principal, SettingsRegistry, SourceConnector, Ulid } from '@prdash/contracts';
import type { LoggerFactory } from '@prdash/core';
import type { AppOptions } from './app.js';
import { localDay } from './worker-handlers.js';
import { composeCredentials, type CredentialsWiring } from './credentials-wiring.js';
import { GLOBAL, createSettings, createTimeModel } from './sections/settings/index.js';
import { createCriteria } from './sections/criteria/index.js';
import { createSourceCredentials } from './sections/credentials/index.js';
import { createActivity, createHistory, localInteractionsFrom } from './sections/activity/index.js';
import { createLinkingService } from './sections/directory/index.js';
import { createCacheQueuePort, createQueue, RANKING_KEYS, readRankingSettings, showDraftsOf, sizeBudgetFor } from './sections/ranking/index.js';
import { adoPlatform, createExclusions, createPrCache, createSourcesService, createVisiblePrs, githubPlatform, SYNC_DEFAULTS, SYNC_KEYS, createIdentityReader, createScopeNodeTree, liveKeysFor } from './sections/sync/index.js';
import { createJobQueue, createSqliteActivityStore, createSqliteClosedPrStore, createSqliteDirectoryStore, createSqliteEventLog, createSqliteInteractionStore, createSqliteInvolvementStore, createSqliteJobStore, createSqlitePullRequestStore, createSqliteSettingsStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createSqliteSyncStateStore, createUnitOfWork, registerStorageRepositories, type Db } from './sections/storage/index.js';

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

export type ServiceParts = Pick<AppOptions, 'sync' | 'live' | 'directory' | 'criteria' | 'sources' | 'credentials' | 'queue' | 'history'>;

export function serviceCompose(wiring: ServiceWiring): (ctx: { db: Db; ulid: () => Ulid; principal: Principal; dataDir: string; logs: LoggerFactory }) => ServiceParts {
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
    const criteria = createCriteria({ unitOfWork: registry.unitOfWork(), resolver: settings.resolver, ids: { ulid }, clock: { now }, principal });
    const credentials = composeCredentials(wiring, { db, ulid, principal, dataDir, logs });
    const sourcesService = createSourcesService({
      stores: { sources, identities: createSqliteSourceIdentityStore({ db }) },
      unitOfWork: registry.forSection('sync'),
      connectors: wiring.connectors ?? { list: () => [] },
      platforms: [githubPlatform, adoPlatform],
      credentials: createSourceCredentials(credentials),
      credentialTesting: credentials,
      ownerId: principal.id,
      now,
      log: logs.log('prdash:sync:sources'),
    });
    // The queue reads the PR cache the worker keeps, through the exclusion filter, as the person signed in on each source (F02 T020).
    const identities = createIdentityReader({ stores: { sources, identities: createSqliteSourceIdentityStore({ db }) } });
    const cache = createPrCache({ unitOfWork: registry.unitOfWork(), stores: { pullRequests: createSqlitePullRequestStore({ db, now }), involvement: createSqliteInvolvementStore({ db }) }, now });
    const prs = createVisiblePrs({ cache, excluded: async (scope) => (await settings.resolver.get<boolean>(SYNC_KEYS.excluded, scope, principal)).value });
    const queue = createQueue({
      port: createCacheQueuePort({
        prs,
        sources,
        identities,
        sizeBudgetFor: (who, scopeKey) => sizeBudgetFor(settings.resolver, who, { level: 'repo', key: scopeKey }),
        defaultP75Hours: async (who) => (await readRankingSettings(settings.resolver, who)).defaultP75Hours,
        workingWindow: async (who) => (await createTimeModel(settings).activeWindow(GLOBAL, who)).window,
        now,
      }),
      settings: (who) => readRankingSettings(settings.resolver, who),
    });
    // History reads the real closed-PR, Activity and interaction stores: an empty state until something closes, never the fixture.
    const history = createHistory({
      closed: createSqliteClosedPrStore(db),
      activity: activity.query,
      local: localInteractionsFrom(createSqliteInteractionStore(db)),
      clock,
    });
    return {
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
      credentials: { service: credentials },
      sources: { sources: sourcesService, exclusions: createExclusions({ settings, principal, sources }) },
      sync: {
        stores: { sources, state: createSqliteSyncStateStore({ db }) },
        queue: createJobQueue({ store: createSqliteJobStore(db), now, ulid }),
        principal,
        intervalMs: async () => (await settings.resolver.get<number>(SYNC_KEYS.intervalMinutes, GLOBAL, principal)).value * 60_000 || SYNC_DEFAULTS.intervalMinutes * 60_000,
        now,
      },
      live: { events: createSqliteEventLog({ db, now, ulid }), keysFor: (event) => (event.kind === 'directory.changed' ? [LIVE_KEY_DIRECTORY] : event.kind === 'criteria.changed' ? [LIVE_KEY_CRITERIA] : liveKeysFor(event)) },
      criteria: criteria.handlers,
      directory: {
        service: createLinkingService({ store: createSqliteDirectoryStore(db), ownerId: principal.id, ulid, now }),
        sources: async () => {
          const identities = await createIdentityReader({ stores: { sources, identities: createSqliteSourceIdentityStore({ db }) } }).read(principal.id);
          const groups = new Map(identities.map((i) => [i.source.id, i.identity.groupsReadable]));
          return (await sources.list(principal.id)).map((s) => ({ id: s.id, name: s.displayName, platform: s.platform, groupsReadable: groups.get(s.id) ?? null }));
        },
      },
    };
  };
}
