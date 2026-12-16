import type { Principal, ReviewEngine, SettingsRegistry, Ulid } from '@prdash/contracts';
import type { LoggerFactory, Registry } from '@prdash/core';
import { ACTIVITY_RETENTION_KEY, createActivity, pruneActivity } from './sections/activity/index.js';
import { BREAKER_FAILURES_KEY, BREAKER_STATE_KEY, DEFAULT_BREAKER_FAILURES, createBreaker, createCapsCache, createCostLedger, createKeyValueBreakerStore, createReviewRunHandler, resolvePathCaps } from './sections/agent-runner/index.js';
import { recurringHandler, type RecurringSpec } from './sections/service/recurring.js';
import type { WorkerParts } from './sections/service/process.js';
import { GLOBAL, createBackgroundGate, createKeyScopeTree, createSettings, createTimeModel } from './sections/settings/index.js';
import { createSqliteActivityStore, createSqliteLedgerStore, createSqliteMeta, createSqliteSettingsStore, type Db } from './sections/storage/index.js';

/**
 * The worker's composition root: every part the worker needs, built on its own database connection, so the cost ledger,
 * the breaker and the Activity log share one transaction with the job queue. Today: `review.run` and the daily Activity
 * prune. Sync and the rest join as their sections land.
 */
export interface WorkerWiring {
  engines: Registry<ReviewEngine>;
  /** The registered settings keys (`registrations.ts`): the resolver reads defaults and schemas from it. */
  settingKeys: SettingsRegistry;
  now: () => number;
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

export function workerCompose(wiring: WorkerWiring): (ctx: { db: Db; ulid: () => Ulid; principal: Principal; logs: LoggerFactory }) => WorkerParts {
  const { now } = wiring;
  return ({ db, ulid, principal, logs }) => {
    const log = logs.log('prdash:service:worker');
    const clock = { now, localDay: (at: number = now()): string => localDay(at) };
    const ids = { ulid };

    // Settings: the SQLite store, and the scope tree read off the natural keys until sync's scope_node exists.
    const settings = createSettings({ registry: wiring.settingKeys, store: createSqliteSettingsStore(db), tree: createKeyScopeTree(), clock, ids });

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

    return { handlers: [reviewRun, pruneJob], gate, activity: record, recurring: [prune] };
  };
}
