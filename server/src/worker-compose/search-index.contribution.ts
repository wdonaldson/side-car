import { catchUpSearchIndex } from '../sections/ranking/index.js';
import { recurringHandler, type RecurringSpec } from '../sections/service/recurring.js';
import { createSqliteSearchIndex } from '../sections/storage/index.js';
import type { WorkerContribution } from './context.js';
import { eventLogOf } from './events-prune.contribution.js';

export const SEARCH_INDEX_KIND = 'search.index';
export const SEARCH_INDEX_EVERY_MS = 30_000;

export const searchIndexContribution: WorkerContribution = (ctx) => {
  const { db, now, log } = ctx;
  const eventLog = eventLogOf(ctx);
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
  return { handlers: [searchJob], recurring: [searchSpec] };
};
