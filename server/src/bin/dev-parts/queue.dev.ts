import { DEV_QUEUE_PRINCIPAL, builtinViewSet, createFixtureQueuePort, createQueue } from '../../sections/ranking/index.js';
import type { DevContext, DevContribution } from './context.js';

/** The fixture queue port the queue and Focus share. */
export const queuePortOf = (ctx: DevContext) => ctx.once('queue-port', () => createFixtureQueuePort());

/** "Show draft PRs" is held in memory here (off at every start); the real service keeps it as the ranking.showDrafts setting. */
export const draftsOf = (ctx: DevContext) =>
  ctx.once('drafts', () => {
    let showDrafts = false;
    return { get: () => Promise.resolve(showDrafts), set: (_who: unknown, show: boolean) => { showDrafts = show; return Promise.resolve(); } };
  });

export const queueDev: DevContribution = (ctx) => {
  const drafts = draftsOf(ctx);
  return { queue: { queue: createQueue({ port: queuePortOf(ctx), showDrafts: drafts.get, views: () => Promise.resolve(builtinViewSet()) }), principal: DEV_QUEUE_PRINCIPAL, drafts } };
};
