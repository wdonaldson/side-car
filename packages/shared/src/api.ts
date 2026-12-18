/**
 * The server-web API (ADR-0012): TypeBox schemas, one per request body and response, and a route table that both
 * the server (to validate) and the client (to type) read. Paths start with `/api/v1`; adding a field or a route is
 * compatible, anything else is `/api/v2`. This file holds data only.
 *
 * Each section's schemas and routes are in their own file under `api/` (ADR-0025); this file re-exports them and merges the route
 * tables, so every import of `@prdash/shared` is as it was.
 */
import type { Static, TSchema } from '@sinclair/typebox';
export * from './api/core.js';
export * from './api/history.js';
export * from './api/sources.js';
export * from './api/credentials.js';
export * from './api/sync.js';
export * from './api/directory.js';
export * from './api/queue.js';
export * from './api/focus.js';
export * from './api/criteria.js';
export { route, type RouteDef } from './api/route.js';
import { coreRoutes } from './api/core.js';
import { historyRoutes } from './api/history.js';
import { sourcesRoutes } from './api/sources.js';
import { credentialsRoutes } from './api/credentials.js';
import { syncRoutes } from './api/sync.js';
import { directoryRoutes } from './api/directory.js';
import { queueRoutes } from './api/queue.js';
import { focusRoutes } from './api/focus.js';
import { criteriaRoutes } from './api/criteria.js';
import type { RouteDef } from './api/route.js';

/** Every route the UI may call. A section adds its routes in its own file under `api/`, with their schemas, in the same change as the handler. */
export const routes = {
  ...coreRoutes,
  ...historyRoutes,
  ...sourcesRoutes,
  ...credentialsRoutes,
  ...syncRoutes,
  ...directoryRoutes,
  ...queueRoutes,
  ...focusRoutes,
  ...criteriaRoutes,
} as const;

export type Routes = typeof routes;
export type BodyOf<R extends RouteDef> = R['body'] extends TSchema ? Static<R['body']> : undefined;
export type ResponseOf<R extends RouteDef> = Static<R['response']>;
export type QueryOf<R extends RouteDef> = NonNullable<R['query']> extends TSchema ? Static<NonNullable<R['query']>> : undefined;
