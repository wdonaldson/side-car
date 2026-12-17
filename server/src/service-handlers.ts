import { LIVE_KEY_CRITERIA, LIVE_KEY_DIRECTORY } from '@prdash/shared';
import type { Principal, SettingsRegistry, SourceConnector, Ulid } from '@prdash/contracts';
import type { LoggerFactory } from '@prdash/core';
import type { AppOptions } from './app.js';
import { localDay } from './worker-handlers.js';
import { composeCredentials, type CredentialsWiring } from './credentials-wiring.js';
import { GLOBAL, createSettings } from './sections/settings/index.js';
import { createCriteria } from './sections/criteria/index.js';
import { createSourceCredentials } from './sections/credentials/index.js';
import { createLinkingService } from './sections/directory/index.js';
import { adoPlatform, createExclusions, createSourcesService, githubPlatform, SYNC_DEFAULTS, SYNC_KEYS, createIdentityReader, createScopeNodeTree, liveKeysFor } from './sections/sync/index.js';
import { createJobQueue, createSqliteDirectoryStore, createSqliteEventLog, createSqliteJobStore, createSqliteSettingsStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createSqliteSyncStateStore, createUnitOfWork, registerStorageRepositories, type Db } from './sections/storage/index.js';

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

export type ServiceParts = Pick<AppOptions, 'sync' | 'live' | 'directory' | 'criteria' | 'sources' | 'credentials'>;

export function serviceCompose(wiring: ServiceWiring): (ctx: { db: Db; ulid: () => Ulid; principal: Principal; dataDir: string; logs: LoggerFactory }) => ServiceParts {
  const { now } = wiring;
  return ({ db, ulid, principal, dataDir, logs }) => {
    const sources = createSqliteSourceStore({ db });
    const settings = createSettings({
      registry: wiring.settingKeys,
      store: createSqliteSettingsStore(db),
      tree: createScopeNodeTree({ sources, ownerId: principal.id }),
      clock: { now, localDay: (at: number = now()): string => localDay(at) },
      ids: { ulid },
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
    return {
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
