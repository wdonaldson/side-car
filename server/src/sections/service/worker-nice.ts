import type { Logger } from '@prdash/core';
import type { ProcessOps } from './processes.js';
import type { WorkerHandler } from './worker-types.js';

/** Engine processes run at lower priority (ADR-0009): a child a job attaches is niced as it is recorded. */
export function withNice(handler: WorkerHandler, level: (() => number) | undefined, processes: ProcessOps, log: Logger): WorkerHandler {
  if (level === undefined || processes.setPriority === undefined) return handler;
  return {
    ...handler,
    handle: (lease, signal) =>
      handler.handle(
        {
          ...lease,
          attachChild: (pid, startedAt) => {
            try {
              processes.setPriority?.(pid, level());
            } catch (e) {
              log.warn('worker.nice-failed', { pid, error: e instanceof Error ? e.message : String(e) });
            }
            return lease.attachChild(pid, startedAt);
          },
        },
        signal,
      ),
  };
}
