import type { Principal } from '@prdash/contracts';
import { routes } from '@prdash/shared';
import { ApiFailure, handler, type Handler } from '../../../api.js';
import { filterFromQuery, type History } from './domain/history.js';

export interface HistoryHandlerDeps {
  history: History;
  /** Whose History it is: the one local user in phase 1. */
  principal: Principal;
}

/** The read routes of History (`GET /history`, `GET /history/entry`). Read-only: nothing here writes or reaches a platform. */
export function historyHandlers(deps: HistoryHandlerDeps): Handler[] {
  return [
    handler(routes.history, ({ query }) => deps.history.list(deps.principal, filterFromQuery(query))),
    handler(routes.historyEntry, async ({ query }) => {
      const detail = await deps.history.detail(deps.principal, query.pr);
      if (detail === undefined) throw new ApiFailure(404, 'not-in-history', 'That pull request is not in History.');
      return detail;
    }),
  ] as unknown as Handler[];
}
