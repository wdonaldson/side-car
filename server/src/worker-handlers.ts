import { join } from 'node:path';
import type { Principal, ReviewEngine, SettingsRegistry, SourceConnector, Ulid } from '@prdash/contracts';
import type { LoggerFactory, Registry } from '@prdash/core';
import { ACTIVITY_RETENTION_KEY, HISTORY_RETENTION_KEY, createActivity, pruneActivity, pruneHistory } from './sections/activity/index.js';
import { BREAKER_FAILURES_KEY, BREAKER_STATE_KEY, DEFAULT_BREAKER_FAILURES, createBreaker, createCapsCache, createCostLedger, createKeyValueBreakerStore, createReviewRunHandler, resolvePathCaps } from './sections/agent-runner/index.js';
import { describeAgeTrim, describeTrim, enforceAge, enforceQuota, type ItemKind, type QuotaResult } from './sections/service/quota.js';
import { recurringHandler, recurringKey, type RecurringSpec } from './sections/service/recurring.js';
import { notDetectedEnvironment, type HostEnvironment } from './sections/service/environment.js';
import { createResourceGuard } from './sections/service/resource-guard.js';
import { SERVICE_DEFAULTS, SERVICE_KEYS, readResourcePolicy, readServiceSetting } from './sections/service/settings.js';
import type { WorkerParts } from './sections/service/process.js';
import { GLOBAL, createBackgroundGate, createSettings, createTimeModel } from './sections/settings/index.js';
import { POLL_KIND, POLL_PAYLOAD_VERSION, SYNC_DEFAULTS, SYNC_KEYS, createCycle, createIdentityCapture, createIdentityReader, createPollHandler, createPrCache, createScopeNodeTree, type SourceCredentials } from './sections/sync/index.js';
import { createIdentityBuilder, createLinkingService } from './sections/directory/index.js';
import { catchUpSearchIndex } from './sections/ranking/index.js';
import { composeCredentials } from './credentials-wiring.js';
import { createSourceCredentials } from './sections/credentials/index.js';
import { createJobQueue, createSqliteActivityStore, createSqliteClosedPrStore, createSqliteDirectoryStore, createSqliteEventLog, createSqliteInvolvementStore, createSqliteJobStore, createSqliteLedgerStore, createSqliteMeta, createSqlitePullRequestStore, createSqliteSearchIndex, createSqliteSettingsStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createSqliteSyncStateStore, createUnitOfWork, pruneEvents, registerStorageRepositories, type Db } from './sections/storage/index.js';

/**
 * The worker's composition root: every part the worker needs, built on its own database connection, so the cost ledger,
 * the breaker and the Activity log share one transaction with the job queue. Today: `review.run` and the daily Activity
 * and change-event prunes. Sync and the rest join as their sections land.
 */
export interface WorkerWiring {
  engines: Registry<ReviewEngine>;
  /** The registered settings keys (`registrations.ts`): the resolver reads defaults and schemas from it. */
  settingKeys: SettingsRegistry;
  now: () => number;
  /** The registered connectors (`registrations.ts`): the poll reads each source through the one for its platform. Default: none registered. */
  connectors?: { list(): readonly SourceConnector[] };
  /**
   * The token source for a source. Default: the credentials section's, built on the worker's own database connection, so a poll
   * reads the credential the user set up at the moment it needs it (F12, #29). A test passes its own.
   */
  credentials?: SourceCredentials;
  /** The app's own environment, for the tools the credentials section starts (`gh`, `az`, the keychain). Default: empty. Only `bin/worker.ts` and `bin/foreground.ts` pass the real one. */
  env?: NodeJS.ProcessEnv;
  /** What the machine says about power and network. Default: not detected, so nothing here reads the host; only `bin/worker.ts` passes the real reader (#212). */
  environment?: HostEnvironment;
}

/** The user's local day as [midnight, next midnight) in epoch ms (time zone and DST are the system's). */
export function localDayWindow(at: number): { start: number; end: number } {
  const d = new Date(at);
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const end = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  return { start, end };
}

export const localDay = (at: number): string => {
  const d = new Date(at);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export const ACTIVITY_PRUNE_KIND = 'activity.prune';
export const ACTIVITY_PRUNE_EVERY_MS = 24 * 3_600_000;

export const HISTORY_PRUNE_KIND = 'history.prune';
export const HISTORY_PRUNE_EVERY_MS = 24 * 3_600_000;
export const EVENTS_PRUNE_KIND = 'events.prune';
export const EVENTS_PRUNE_EVERY_MS = 24 * 3_600_000;

export const SYNC_RECONCILE_KIND = 'sync.reconcile';
export const SEARCH_INDEX_KIND = 'search.index';
export const SEARCH_INDEX_EVERY_MS = 30_000;
export const SYNC_RECONCILE_EVERY_MS = 60_000;
export const DIRECTORY_REFRESH_KIND = 'directory.refresh';
export const DIRECTORY_REFRESH_EVERY_MS = 60_000;
/** A new source's first poll runs within this long, spread so several added at once do not poll at the same second. */
export const SYNC_FIRST_POLL_JITTER_MS = 30_000;

export const QUOTA_KIND = 'service.quota';
export const QUOTA_EVERY_MS = 3_600_000;

export function workerCompose(wiring: WorkerWiring): (ctx: { db: Db; ulid: () => Ulid; principal: Principal; logs: LoggerFactory; dataDir: string; worktreeRoot: string; inUseWorktrees: () => readonly string[] }) => WorkerParts {
  const { now } = wiring;
  return ({ db, ulid, principal, logs, dataDir, worktreeRoot, inUseWorktrees }) => {
    const log = logs.log('prdash:service:worker');
    const clock = { now, localDay: (at: number = now()): string => localDay(at) };
    const ids = { ulid };

    // Settings: the SQLite store, and the scope tree over sync's `scope_node` (an undiscovered scope falls back to its source's key chain).
    const settings = createSettings({ registry: wiring.settingKeys, store: createSqliteSettingsStore(db), tree: createScopeNodeTree({ sources: createSqliteSourceStore({ db }), ownerId: principal.id }), clock, ids });

    // The Activity log. A write is synchronous underneath, so one made inside a job's transaction joins it.
    const activityStore = createSqliteActivityStore(db);
    const activity = createActivity({ store: activityStore, clock, ids });
    const record = (data: Parameters<typeof activity.recorder.record>[1]): Promise<void> => activity.recorder.record(principal, data).then(() => undefined);

    // The active-hours gate, from the same settings.
    const gate = createBackgroundGate({ time: createTimeModel(settings), principal });

    // The caps and the breaker's N come from settings, read ahead of the lease (admission is synchronous).
    const caps = createCapsCache((scope) => resolvePathCaps(settings.resolver, principal, scope));
    let maxFailures = DEFAULT_BREAKER_FAILURES;
    const ledger = createCostLedger({
      store: createSqliteLedgerStore({ db, ulid, localDay }),
      ownerId: principal.id,
      now,
      day: localDayWindow,
      policy: () => ({ capsFor: (scope) => caps.capsFor(scope) }),
    });
    const breaker = createBreaker({ store: createKeyValueBreakerStore(createSqliteMeta(db), BREAKER_STATE_KEY), now, maxFailures: () => maxFailures });
    const reviewRun = createReviewRunHandler({
      engines: wiring.engines,
      ledger,
      now,
      breaker,
      onBreakerTrip: (trip) => {
        log.warn('breaker.tripped', { kind: trip.kind, reason: trip.reason });
        void record({ kind: 'system', event: 'breaker-tripped', detail: `Auto-review stopped: ${trip.reason}` }).catch((e: unknown) => log.warn('activity.failed', { error: e instanceof Error ? e.message : String(e) }));
      },
      readiness: {
        async prepare(scopes) {
          await caps.prepare(scopes);
          maxFailures = (await settings.resolver.get<number>(BREAKER_FAILURES_KEY, GLOBAL, principal)).value;
        },
        ready: (scope) => caps.ready(scope),
      },
    });

    // Housekeeping: prune the Activity log once a day, to the retention setting (AC-F13-4.4). It runs while paused.
    const prune: RecurringSpec = { kind: ACTIVITY_PRUNE_KIND, payloadVersion: 1, payload: {}, everyMs: ACTIVITY_PRUNE_EVERY_MS };
    const pruneJob = recurringHandler(
      prune,
      async () => {
        const removed = await pruneActivity({
          store: activityStore,
          ownerId: principal.id,
          now,
          retentionDays: async () => (await settings.resolver.get<number>(ACTIVITY_RETENTION_KEY, GLOBAL, principal)).value,
        });
        log.info('activity.pruned', { removed });
      },
      now,
      { pausable: false },
    );

    // Housekeeping: prune History once a day, to `history.retentionDays` (AC-F02-7.3), with one Activity entry per run. Runs while paused.
    const closedPrs = createSqliteClosedPrStore(db);
    const historyPrune: RecurringSpec = { kind: HISTORY_PRUNE_KIND, payloadVersion: 1, payload: {}, everyMs: HISTORY_PRUNE_EVERY_MS };
    const historyPruneJob = recurringHandler(
      historyPrune,
      async () => {
        const removed = await pruneHistory({
          closed: closedPrs,
          ownerId: principal.id,
          now,
          retentionDays: async () => (await settings.resolver.get<number>(HISTORY_RETENTION_KEY, GLOBAL, principal)).value,
          record: (detail) => record({ kind: 'system', event: 'history-pruned', detail }),
        });
        log.info('history.pruned', { removed });
      },
      now,
      { pausable: false },
    );

    // Housekeeping: prune the change-event log once a day (ADR-0011). The age is `sync.eventRetentionDays` (default 90),
    // read through the resolver on each run, so a change takes effect at the next prune. Runs while paused.
    const eventLog = createSqliteEventLog({ db, now, ulid });
    const eventsPrune: RecurringSpec = { kind: EVENTS_PRUNE_KIND, payloadVersion: 1, payload: {}, everyMs: EVENTS_PRUNE_EVERY_MS };
    const eventsPruneJob = recurringHandler(
      eventsPrune,
      async () => {
        const removed = await pruneEvents({ log: eventLog, now, retentionDays: async () => (await settings.resolver.get<number>(SYNC_KEYS.eventRetentionDays, GLOBAL, principal)).value });
        log.info('events.pruned', { removed });
      },
      now,
      { pausable: false },
    );

    // The queue search index (F02 T016): a derived table, kept current from the change events and rebuilt from the cache when it
    // has never run. Local reads and writes only, so it runs while paused.
    const searchIndex = createSqliteSearchIndex(db);
    const searchSpec: RecurringSpec = { kind: SEARCH_INDEX_KIND, payloadVersion: 1, payload: {}, everyMs: SEARCH_INDEX_EVERY_MS };
    const searchJob = recurringHandler(
      searchSpec,
      async () => {
        const handled = await catchUpSearchIndex({ log: eventLog, index: searchIndex });
        if (handled > 0) log.info('search.indexed', { events: handled });
      },
      now,
      { pausable: false },
    );

    // Sync: one `sync.poll` row per source, each re-arming itself (plan D2). A source added after the worker started has no row yet:
    // a minute-by-minute reconcile makes sure each source has its one row, its first poll soon, and never a second one.
    const unitOfWork = createUnitOfWork(db);
    registerStorageRepositories(unitOfWork, { now, ulid, localDay });
    const sourceStore = createSqliteSourceStore({ db });
    const identityStore = createSqliteSourceIdentityStore({ db });
    const credentialSource = createSourceCredentials(composeCredentials({ now, ...(wiring.env === undefined ? {} : { env: wiring.env }) }, { db, ulid, principal, dataDir, logs }));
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
      identity: createIdentityCapture({ stores: { identities: identityStore }, now, log: logs.log('prdash:sync:identity') }),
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

    // The directory (F01 T027): accounts, "me" and teams built from what sync recorded about each source's credential. It reads
    // sync's identity tables and writes its own; local only, so it runs while paused.
    const directoryStore = createSqliteDirectoryStore(db);
    const directoryReader = createIdentityReader({ stores: { sources: sourceStore, identities: identityStore } });
    const directoryBuilder = createIdentityBuilder({
      store: directoryStore,
      reader: directoryReader,
      ownerId: principal.id,
      ulid,
    });
    const directoryLinking = createLinkingService({ store: directoryStore, ownerId: principal.id, ulid, now });
    const directoryLog = logs.log('prdash:directory:identity');
    /** What the Identity panel shows, without the times the platform was last asked: it changes only when the panel would. */
    const directoryFingerprint = async (): Promise<string> => {
      const view = await directoryLinking.view();
      const groups = (await directoryReader.read(principal.id)).map((v) => [v.source.id, v.identity.groupsReadable]);
      return JSON.stringify({ groups, people: view.people, suggestions: view.suggestions, accounts: view.accounts.map((a) => Object.fromEntries(Object.entries(a).filter(([k]) => k !== 'firstSeenAt' && k !== 'lastSeenAt'))) });
    };
    let lastDirectory = JSON.stringify({ groups: [], people: [], suggestions: [], accounts: [] });
    const directorySpec: RecurringSpec = { kind: DIRECTORY_REFRESH_KIND, payloadVersion: 1, payload: {}, everyMs: DIRECTORY_REFRESH_EVERY_MS };
    const directoryJob = recurringHandler(
      directorySpec,
      async () => {
        const result = await directoryBuilder.refresh();
        // Accounts that share a verified email are one person (AC-F01-6.2); what the user separated stays separate.
        const linked = await directoryLinking.autoLink();
        if (result.accounts > 0) directoryLog.debug('directory.refreshed', { ...result, linked });
        // Tell an open Identity panel to read again, once per real change (not for each minute the job runs).
        const seen = await directoryFingerprint();
        if (seen !== lastDirectory) {
          lastDirectory = seen;
          await eventLog.append([{ sourceId: 'directory', eventKey: `directory:${ulid()}`, kind: 'directory.changed', backfill: false, payload: {} }]);
        }
      },
      now,
      { pausable: false },
    );

    // Resources: pause on battery and metered networks, engine priority (the nice level is read with the same pass).
    let nice: number = SERVICE_DEFAULTS.engineNice;
    const guard = createResourceGuard({
      environment: wiring.environment ?? notDetectedEnvironment, // only the worker's launcher passes the real reader (#212)
      policy: async () => {
        nice = await readServiceSetting<number>(settings.resolver, principal, SERVICE_KEYS.engineNice);
        return readResourcePolicy(settings.resolver, principal);
      },
      now,
    });

    // Disk quota for worktrees and logs, oldest idle first, with an Activity entry when it bites (ADR-0009). Hourly; runs while paused.
    const stuck = new Set<string>();
    const quota: RecurringSpec = { kind: QUOTA_KIND, payloadVersion: 1, payload: {}, everyMs: QUOTA_EVERY_MS };
    const trim = async (what: string, key: string, root: string, kind: ItemKind): Promise<void> => {
      const maxBytes = await readServiceSetting<number>(settings.resolver, principal, key);
      const r: QuotaResult = await enforceQuota({ root, maxBytes, now, kind, inUse: inUseWorktrees });
      if (r.removed.length === 0 && !(r.stillOver && !stuck.has(root))) {
        if (!r.stillOver) stuck.delete(root);
        return;
      }
      if (r.stillOver) stuck.add(root);
      else stuck.delete(root);
      const detail = describeTrim(what, maxBytes, r);
      log.warn('quota.hit', { root: r.root, before: r.before, after: r.after, removed: r.removed.length });
      await record({ kind: 'system', event: 'quota-trimmed', detail });
    };
    // Retention by age (ADR-0009: logs 7 days, run folders 30). Run folders are user-visible records, so removing them is
    // said in Activity; rotated logs go quietly, one a day, so that is only logged.
    const trimByAge = async (what: string, key: string, root: string, kind: ItemKind, announce: boolean): Promise<void> => {
      const keepDays = await readServiceSetting<number>(settings.resolver, principal, key);
      const r = await enforceAge({ root, maxAgeMs: keepDays * 86_400_000, now, kind });
      if (r.removed.length === 0) return;
      log.info('retention.aged', { root: r.root, removed: r.removed.length, keepDays });
      if (announce) await record({ kind: 'system', event: 'quota-trimmed', detail: describeAgeTrim(what, keepDays, r.removed) });
    };
    const quotaJob = recurringHandler(
      quota,
      async () => {
        await trim('Worktrees', SERVICE_KEYS.worktreeQuotaBytes, worktreeRoot, 'folders');
        await trimByAge('Logs', SERVICE_KEYS.logsKeepDays, join(dataDir, 'logs'), 'files', false);
        await trim('Logs', SERVICE_KEYS.logsQuotaBytes, join(dataDir, 'logs'), 'files');
        await trimByAge('Run folders', SERVICE_KEYS.runsKeepDays, join(dataDir, 'runs'), 'runs', true);
        await trim('Run folders', SERVICE_KEYS.runsQuotaBytes, join(dataDir, 'runs'), 'runs');
      },
      now,
      { pausable: false },
    );

    return { handlers: [reviewRun, pruneJob, historyPruneJob, eventsPruneJob, searchJob, quotaJob, pollJob, reconcileJob, directoryJob], gate, activity: record, recurring: [prune, historyPrune, eventsPrune, searchSpec, quota, reconcile, directorySpec], guard, niceLevel: () => nice };
  };
}
