import type { LoggerFactory } from '@prdash/core';
import { CONTRIBUTIONS } from './compose/index.js';
import { sampleDepsOver } from './compose/sample.contribution.js';
import type { SampleDeps } from './sections/sample/index.js';
import { createServiceContext, type ServiceArgs, type ServiceComposed, type ServiceWiring } from './compose/context.js';

export type { ServiceArgs, ServiceComposed, ServiceParts, ServiceWiring } from './compose/context.js';

/**
 * The service's composition root for what it serves from the database (ADR-0008): the sync status, Sync now and the live
 * channel. The service only reads the database and enqueues jobs; the worker does the polling. Credentials are the one thing it
 * holds, as references (ADR-0005). Each section's part of it is its own file in `compose/` (ADR-0025), listed by a generated
 * index: this file composes none of them by hand, so a PR that changes one section's wiring does not touch it.
 */
export function serviceCompose(wiring: ServiceWiring): (ctx: ServiceArgs) => ServiceComposed {
  return (args) => {
    const ctx = createServiceContext(wiring, args, serviceCompose);
    return Object.assign({}, ...CONTRIBUTIONS.map((contribute) => contribute(ctx))) as ServiceComposed;
  };
}

/** Sample data over the real composition, for the development server (which composes the service by hand) as well as the service. */
export function sampleDeps(wiring: ServiceWiring, ctx: { hasSources: () => Promise<boolean>; logs: LoggerFactory }): SampleDeps {
  return sampleDepsOver(serviceCompose, wiring, ctx);
}
