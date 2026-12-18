import { HISTORY_RETENTION_KEY, pruneHistory } from '../sections/activity/index.js';
import { recurringHandler, type RecurringSpec } from '../sections/service/recurring.js';
import { GLOBAL } from '../sections/settings/index.js';
import { createSqliteClosedPrStore } from '../sections/storage/index.js';
import type { WorkerContribution } from './context.js';

export const HISTORY_PRUNE_KIND = 'history.prune';
export const HISTORY_PRUNE_EVERY_MS = 24 * 3_600_000;

export const historyPruneContribution: WorkerContribution = (ctx) => {
  const { db, principal, now, log, settings, record } = ctx;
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
  return { handlers: [historyPruneJob], recurring: [historyPrune] };
};
