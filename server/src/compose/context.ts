import type { Principal, ScopeRef, SettingsRegistry, SourceConnector, Ulid } from '@prdash/contracts';
import type { LoggerFactory } from '@prdash/core';
import type { AppOptions } from '../app.js';
import type { CredentialsWiring } from '../credentials-wiring.js';
import { localDay } from '../worker-handlers.js';
import { createActivity } from '../sections/activity/index.js';
import type { Engine } from '../sections/criteria/index.js';
import { createSettings } from '../sections/settings/index.js';
import { SYNC_KEYS, createPrCache, createScopeNodeTree, createVisiblePrs } from '../sections/sync/index.js';
import { createSqliteActivityStore, createSqlitePullRequestStore, createSqliteInvolvementStore, createSqliteSettingsStore, createSqliteSourceStore, createUnitOfWork, registerStorageRepositories, type Db } from '../sections/storage/index.js';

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

/** What the service is composed over: one database, one person, one data folder. */
export interface ServiceArgs {
  db: Db;
  ulid: () => Ulid;
  principal: Principal;
  dataDir: string;
  logs: LoggerFactory;
}

/**
 * What every section's contribution starts from: the database, the clock, the settings and the PR cache through the exclusion filter.
 * A section builds what it owns from this, and what other sections share (the criteria engine, the queue's port) it builds once with
 * `once`, so a section asks for it by importing the owner's accessor, in any order (ADR-0025).
 */
export interface ServiceContext extends ServiceArgs {
  wiring: ServiceWiring;
  now: () => number;
  clock: { now: () => number; localDay: (at?: number) => string };
  sources: ReturnType<typeof createSqliteSourceStore>;
  activity: ReturnType<typeof createActivity>;
  settings: ReturnType<typeof createSettings>;
  registry: ReturnType<typeof createUnitOfWork>;
  cache: ReturnType<typeof createPrCache>;
  excluded: (scope: ScopeRef) => Promise<boolean>;
  prs: ReturnType<typeof createVisiblePrs>;
  connectors: { list(): readonly SourceConnector[] };
  /** Composes the service again over another wiring (the sample world does, over a second database). */
  recompose: (wiring: ServiceWiring) => (args: ServiceArgs) => ServiceComposed;
  /** Builds a shared service the first time it is asked for in this composition, and gives the same one after. */
  once<T>(key: string, make: () => T): T;
}

/** What one section adds to the service. The composition merges every contribution (`compose/index.ts`, generated). */
export type ServiceContribution = (ctx: ServiceContext) => Partial<ServiceComposed>;

export function createServiceContext(wiring: ServiceWiring, args: ServiceArgs, recompose: ServiceContext['recompose']): ServiceContext {
  const { now } = wiring;
  const { db, ulid, principal, logs } = args;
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
  const cache = createPrCache({ unitOfWork: registry.unitOfWork(), stores: { pullRequests: createSqlitePullRequestStore({ db, now }), involvement: createSqliteInvolvementStore({ db }) }, now });
  const excluded = async (scope: ScopeRef): Promise<boolean> => (await settings.resolver.get<boolean>(SYNC_KEYS.excluded, scope, principal)).value;
  const prs = createVisiblePrs({ cache, excluded });
  const kept = new Map<string, unknown>();
  return {
    ...args,
    wiring,
    now,
    clock,
    sources,
    activity,
    settings,
    registry,
    cache,
    excluded,
    prs,
    connectors: wiring.connectors ?? { list: () => [] },
    recompose,
    once: <T,>(key: string, make: () => T): T => {
      if (!kept.has(key)) kept.set(key, make());
      return kept.get(key) as T;
    },
  };
}
