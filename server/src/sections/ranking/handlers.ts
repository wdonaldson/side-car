import { randomUUID } from 'node:crypto';
import type { LoggerFactory } from '@prdash/core';
import type { Principal } from '@prdash/contracts';
import { routes } from '@prdash/shared';
import { ApiFailure, handler, type Handler } from '../../api.js';
import type { Queue } from './domain/queue.js';
import { UnknownViewError } from './domain/views.js';

export interface QueueHandlerDeps {
  queue: Queue;
  /** Whose queue it is: the one local user in phase 1. */
  principal: Principal;
  /** Where `prdash:ranking:queue` goes. Default: nowhere (a test or the dev fixture). */
  logs?: LoggerFactory;
  /**
   * The Queue panel's one switch (AC-F02-1.5): whether drafts are listed. Without it the service has no queue settings route
   * (the dev fixture). `set` goes through the settings registry, so the change is validated and reaches the Activity log.
   */
  drafts?: { get(who: Principal): Promise<boolean>; set(who: Principal, show: boolean): Promise<void> };
}

/**
 * The read route of the Full queue (`GET /queue`). Read-only: nothing here writes or reaches a platform. Each read is logged
 * under `prdash:ranking:queue` (Constitution XI) with the request's correlation id: which view, how many filters, how many
 * rows and how long it took. Never the search text and never anything from a PR.
 */
export function queueHandlers(deps: QueueHandlerDeps): Handler[] {
  const { logs } = deps;
  const log = logs?.log('prdash:ranking:queue');
  const { drafts } = deps;
  const settingsRoutes = drafts === undefined ? [] : [
    handler(routes.queueSettings, async () => ({ showDrafts: await drafts.get(deps.principal) })),
    handler(routes.setQueueSettings, async ({ body }) => {
      await drafts.set(deps.principal, body.showDrafts);
      log?.info('queue.settings', { showDrafts: body.showDrafts });
      return { showDrafts: await drafts.get(deps.principal) };
    }),
  ];
  return [
    ...settingsRoutes,
    handler(routes.queue, async ({ query }) => {
      const read = async () => {
        const started = performance.now();
        const result = await deps.queue.select(deps.principal, query).catch((e: unknown) => {
          // A view that is not an enabled `view` criterion (a custom view since deleted, a stale link) is not found, and the client says so.
          if (e instanceof UnknownViewError) throw new ApiFailure(404, 'unknown-view', e.message);
          throw e;
        });
        log?.info('queue.read', {
          view: result.view,
          filters: [query.q, query.source, query.risk, query.author].filter((v) => v !== undefined).length,
          searched: query.q !== undefined,
          rows: result.items.length,
          total: result.total,
          hiddenDrafts: result.hiddenDrafts,
          ms: Math.round(performance.now() - started),
        });
        return result;
      };
      // A read the server has not stamped yet gets its own request id, so every line of it can be found together.
      return logs === undefined ? read() : logs.withCorrelation(logs.current().reqId ?? randomUUID(), read);
    }),
  ] as unknown as Handler[];
}
