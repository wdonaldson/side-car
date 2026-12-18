import type { WorkerParts } from './sections/service/process.js';
import { CONTRIBUTIONS } from './worker-compose/index.js';
import { createWorkerContext, type WorkerArgs, type WorkerWiring } from './worker-compose/context.js';

export { localDay, localDayWindow } from './worker-compose/context.js';
export type { WorkerWiring } from './worker-compose/context.js';
// The job kinds and intervals each contribution file declares (`ACTIVITY_PRUNE_KIND`, `SYNC_RECONCILE_EVERY_MS`, ...), as this file always exported them.
export * from './worker-compose/index.js';

/**
 * The worker's composition root: every part the worker needs, built on its own database connection, so the cost ledger, the breaker
 * and the Activity log share one transaction with the job queue. Each section's part of it is its own file in `worker-compose/`
 * (ADR-0025), listed by a generated index: this file composes none of them by hand, so a PR that adds or changes one job does not touch
 * it. Handlers and recurring jobs of every contribution are joined; the gate, the Activity writer and the nice level come from the one
 * contribution that sets them.
 */
export function workerCompose(wiring: WorkerWiring): (ctx: WorkerArgs) => WorkerParts {
  return (args) => {
    const ctx = createWorkerContext(wiring, args);
    const parts = CONTRIBUTIONS.map((contribute) => contribute(ctx));
    const merged: Partial<WorkerParts> = Object.assign({}, ...parts.map((p) => ({ ...p, handlers: undefined, recurring: undefined })));
    return {
      ...merged,
      handlers: parts.flatMap((p) => p.handlers ?? []),
      // `record` is the worker's Activity writer: every handler that records uses the same one.
      activity: ctx.record,
      recurring: parts.flatMap((p) => p.recurring ?? []),
    };
  };
}
