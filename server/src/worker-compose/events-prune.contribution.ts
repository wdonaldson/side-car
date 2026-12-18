import { recurringHandler, type RecurringSpec } from '../sections/service/recurring.js';
import { GLOBAL } from '../sections/settings/index.js';
import { createSqliteEventLog, pruneEvents } from '../sections/storage/index.js';
import { SYNC_KEYS } from '../sections/sync/index.js';
import type { WorkerContext, WorkerContribution } from './context.js';

export const EVENTS_PRUNE_KIND = 'events.prune';
export const EVENTS_PRUNE_EVERY_MS = 24 * 3_600_000;

/** The change-event log, built once per worker: the prune, the search index and the directory share it. */
export const eventLogOf = (ctx: WorkerContext) => ctx.once('eventLog', () => createSqliteEventLog({ db: ctx.db, now: ctx.now, ulid: ctx.ulid }));

export const eventsPruneContribution: WorkerContribution = (ctx) => {
  const { principal, now, log, settings } = ctx;
  const eventLog = eventLogOf(ctx);
  // Housekeeping: prune the change-event log once a day (ADR-0011). The age is `sync.eventRetentionDays` (default 90),
  // read through the resolver on each run, so a change takes effect at the next prune. Runs while paused.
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
  return { handlers: [eventsPruneJob], recurring: [eventsPrune] };
};
