import { LIVE_KEY_CRITERIA, LIVE_KEY_DIRECTORY } from '@prdash/shared';
import type { Principal, SettingsRegistry, Ulid } from '@prdash/contracts';
import type { AppOptions } from './app.js';
import { localDay } from './worker-handlers.js';
import { GLOBAL, createSettings } from './sections/settings/index.js';
import { createCriteria } from './sections/criteria/index.js';
import { createLinkingService } from './sections/directory/index.js';
import { SYNC_DEFAULTS, SYNC_KEYS, createIdentityReader, createScopeNodeTree, liveKeysFor } from './sections/sync/index.js';
import { createJobQueue, createSqliteDirectoryStore, createSqliteEventLog, createSqliteJobStore, createSqliteSettingsStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createSqliteSyncStateStore, createUnitOfWork, registerStorageRepositories, type Db } from './sections/storage/index.js';

/**
 * The service's composition root for what it serves from the database (ADR-0008): the sync status, Sync now and the live
 * channel. The service only reads the database and enqueues jobs; the worker does the polling. It holds no credential and makes
 * no platform call: the sources and the worker's token source are separate (T036, T042).
 */
export interface ServiceWiring {
  /** The registered settings keys (`registrations.ts`): the status reads `sync.intervalMinutes` to say when a source is stale. */
  settingKeys: SettingsRegistry;
  now: () => number;
}

export type ServiceParts = Pick<AppOptions, 'sync' | 'live' | 'directory' | 'criteria'>;

export function serviceCompose(wiring: ServiceWiring): (ctx: { db: Db; ulid: () => Ulid; principal: Principal }) => ServiceParts {
  const { now } = wiring;
  return ({ db, ulid, principal }) => {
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
    return {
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
