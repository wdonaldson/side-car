import type { Principal } from '@prdash/contracts';
import { routes } from '@prdash/shared';
import { handler, type Handler } from '../../api.js';
import type { Queue } from './domain/queue.js';

export interface QueueHandlerDeps {
  queue: Queue;
  /** Whose queue it is: the one local user in phase 1. */
  principal: Principal;
}

/** The read route of the Full queue (`GET /queue`). Read-only: nothing here writes or reaches a platform. */
export function queueHandlers(deps: QueueHandlerDeps): Handler[] {
  return [handler(routes.queue, ({ query }) => deps.queue.select(deps.principal, query))] as unknown as Handler[];
}
