import { createHistory, localInteractionsFrom } from '../sections/activity/index.js';
import { createVisibleClosedPrs } from '../sections/sync/index.js';
import { createSqliteClosedPrStore, createSqliteInteractionStore } from '../sections/storage/index.js';
import type { ServiceContribution } from './context.js';

export const history: ServiceContribution = (ctx) => {
  const { db, principal, clock, activity, excluded } = ctx;
  // History reads the real closed-PR, Activity and interaction stores: an empty state until something closes, never the fixture.
  const history = createHistory({
    closed: createVisibleClosedPrs({ closed: createSqliteClosedPrStore(db), excluded }),
    activity: activity.query,
    local: localInteractionsFrom(createSqliteInteractionStore(db)),
    clock,
  });
  return { history: { history, principal } };
};
