import { composeCredentials } from '../credentials-wiring.js';
import { createSourceCredentials } from '../sections/credentials/index.js';
import { recurringHandler, recurringKey, type RecurringSpec } from '../sections/service/recurring.js';
import { GLOBAL } from '../sections/settings/index.js';
import { createJobQueue, createSqliteInvolvementStore, createSqliteJobStore, createSqlitePullRequestStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createSqliteSyncStateStore, createUnitOfWork, registerStorageRepositories } from '../sections/storage/index.js';
import { POLL_KIND, POLL_PAYLOAD_VERSION, SYNC_DEFAULTS, SYNC_KEYS, createCycle, createIdentityCapture, createPollHandler, createPrCache } from '../sections/sync/index.js';
import { localDay, type WorkerContext, type WorkerContribution } from './context.js';

export const SYNC_RECONCILE_KIND = 'sync.reconcile';
export const SYNC_RECONCILE_EVERY_MS = 60_000;
/** A new source's first poll runs within this long, spread so several added at once do not poll at the same second. */
export const SYNC_FIRST_POLL_JITTER_MS = 30_000;

/** The source store and the identity store, built once per worker: sync and the directory share them. */
export const sourceStoreOf = (ctx: WorkerContext) => ctx.once('sourceStore', () => createSqliteSourceStore({ db: ctx.db }));
export const identityStoreOf = (ctx: WorkerContext) => ctx.once('identityStore', () => createSqliteSourceIdentityStore({ db: ctx.db }));

export const syncContribution: WorkerContribution = (ctx) => {
  const { db, ulid, principal, logs, dataDir, now, wiring, settings, record } = ctx;
  // Sync: one `sync.poll` row per source, each re-arming itself (plan D2). A source added after the worker started has no row yet:
  // a minute-by-minute reconcile makes sure each source has its one row, its first poll soon, and never a second one.
  const unitOfWork = createUnitOfWork(db);
  registerStorageRepositories(unitOfWork, { now, ulid, localDay });
  const sourceStore = sourceStoreOf(ctx);
  const identityStore = identityStoreOf(ctx);
  const credentialsService = composeCredentials({ now, ...(wiring.env === undefined ? {} : { env: wiring.env }) }, { db, ulid, principal, dataDir, logs });
  const credentialSource = createSourceCredentials(credentialsService);
  const syncCycle = createCycle({
    stores: { sources: sourceStore, identities: identityStore, state: createSqliteSyncStateStore({ db }) },
    unitOfWork: unitOfWork.unitOfWork(),
    cache: createPrCache({ unitOfWork: unitOfWork.unitOfWork(), stores: { pullRequests: createSqlitePullRequestStore({ db, now }), involvement: createSqliteInvolvementStore({ db }) }, now }),
    connectors: wiring.connectors ?? { list: () => [] },
    credentials: wiring.credentials ?? credentialSource,
    excluded: async (scope) => (await settings.resolver.get<boolean>(SYNC_KEYS.excluded, scope, principal)).value,
    reservePercent: async () => (await settings.resolver.get<number>(SYNC_KEYS.rateReservePercent, GLOBAL, principal)).value,
    fullRefreshEvery: async () => (await settings.resolver.get<number>(SYNC_KEYS.fullRefreshEvery, GLOBAL, principal)).value,
    now, ulid, activity: record, log: logs.log('prdash:sync:cycle'),
    identity: createIdentityCapture({ stores: { identities: identityStore }, credentials: credentialsService, now, log: logs.log('prdash:sync:identity') }),
  });
  const pollJob = createPollHandler({
    cycle: syncCycle,
    intervalMs: async () => (await settings.resolver.get<number>(SYNC_KEYS.intervalMinutes, GLOBAL, principal)).value * 60_000 || SYNC_DEFAULTS.intervalMinutes * 60_000,
    now,
    log: logs.log('prdash:sync:poll'),
  });
  const queue = createJobQueue({ store: createSqliteJobStore(db), now, ulid });
  const reconcile: RecurringSpec = { kind: SYNC_RECONCILE_KIND, payloadVersion: 1, payload: {}, everyMs: SYNC_RECONCILE_EVERY_MS };
  const reconcileJob = recurringHandler(
    reconcile,
    async () => {
      for (const source of await sourceStore.list(principal.id)) {
        await queue.enqueue(POLL_KIND, POLL_PAYLOAD_VERSION, { sourceId: source.id }, principal, { dedupeKey: recurringKey(POLL_KIND, source.id), notBefore: now() + Math.floor(Math.random() * SYNC_FIRST_POLL_JITTER_MS) });
      }
    },
    now,
    { pausable: false },
  );
  return { handlers: [pollJob, reconcileJob], recurring: [reconcile] };
};
