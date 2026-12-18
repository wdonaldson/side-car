import { BREAKER_FAILURES_KEY, BREAKER_STATE_KEY, DEFAULT_BREAKER_FAILURES, createBreaker, createCapsCache, createCostLedger, createKeyValueBreakerStore, createReviewRunHandler, resolvePathCaps } from '../sections/agent-runner/index.js';
import { GLOBAL } from '../sections/settings/index.js';
import { createSqliteLedgerStore, createSqliteMeta } from '../sections/storage/index.js';
import { localDay, localDayWindow, type WorkerContribution } from './context.js';

/** `review.run`: the cost ledger, the breaker and the engines, on the worker's own connection. */
export const reviewContribution: WorkerContribution = (ctx) => {
  const { db, ulid, principal, now, wiring, log, settings, record } = ctx;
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
  return { handlers: [reviewRun] };
};
