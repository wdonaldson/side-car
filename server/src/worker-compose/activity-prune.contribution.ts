import { ACTIVITY_RETENTION_KEY, pruneActivity } from '../sections/activity/index.js';
import { recurringHandler, type RecurringSpec } from '../sections/service/recurring.js';
import { GLOBAL } from '../sections/settings/index.js';
import type { WorkerContribution } from './context.js';

export const ACTIVITY_PRUNE_KIND = 'activity.prune';
export const ACTIVITY_PRUNE_EVERY_MS = 24 * 3_600_000;

export const activityPruneContribution: WorkerContribution = (ctx) => {
  const { principal, now, log, settings, activityStore } = ctx;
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
  return { handlers: [pruneJob], recurring: [prune] };
};
