import { randomUUID } from 'node:crypto';
import type { Principal } from '@prdash/contracts';
import type { LoggerFactory } from '@prdash/core';
import { routes } from '@prdash/shared';
import { handler, type Handler } from '../../../api.js';
import type { FocusService } from '../app/service.js';

export interface FocusHandlerDeps {
  service: FocusService;
  /** Whose Focus it is: the one local user in phase 1. */
  principal: Principal;
  /** Where `prdash:focus:read` goes. Default: nowhere. */
  logs?: LoggerFactory;
}

/**
 * The read routes of Focus (`GET /focus`, `GET /focus/count`). They write nothing and reach no platform. A read is logged under
 * `prdash:focus:read` with the request's correlation id: how many Critical and Other, how long it took. Never a title, an
 * excerpt or anything else from a PR.
 */
export function focusHandlers(deps: FocusHandlerDeps): Handler[] {
  const { logs, service, principal } = deps;
  const log = logs?.log('prdash:focus:read');
  const correlated = <T>(read: () => Promise<T>): Promise<T> => (logs === undefined ? read() : logs.withCorrelation(logs.current().reqId ?? randomUUID(), read));
  return [
    handler(routes.focus, ({ query }) =>
      correlated(async () => {
        const started = performance.now();
        const result = await service.read(principal, query.ff === undefined ? {} : { ff: query.ff });
        log?.info('focus.read', { critical: result.critical.length, other: result.other.length, hiddenDrafts: result.hiddenDrafts, filtered: query.ff !== undefined, ms: Math.round(performance.now() - started) });
        return result;
      }),
    ),
    handler(routes.focusCount, () => correlated(async () => ({ count: await service.count(principal) }))),
  ] as unknown as Handler[];
}
