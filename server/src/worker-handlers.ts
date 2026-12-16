import type { Principal, ReviewEngine, Ulid } from '@prdash/contracts';
import type { Registry } from '@prdash/core';
import { createCostLedger, createReviewRunHandler } from './sections/agent-runner/index.js';
import type { WorkerHandler } from './sections/service/process.js';
import { createSqliteLedgerStore, type Db } from './sections/storage/index.js';

/**
 * The worker's composition root: which job kinds it runs, wired to the worker's own database connection, so the cost
 * ledger and the job queue share one transaction. Today: `review.run`. Sync and the rest join as their sections land.
 */
export interface WorkerWiring {
  engines: Registry<ReviewEngine>;
  now: () => number;
}

/** The user's local day as [midnight, next midnight) in epoch ms (time zone and DST are the system's). */
export function localDayWindow(at: number): { start: number; end: number } {
  const d = new Date(at);
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const end = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  return { start, end };
}

const localDay = (at: number): string => {
  const d = new Date(at);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export function workerHandlers(wiring: WorkerWiring): (ctx: { db: Db; ulid: () => Ulid; principal: Principal }) => WorkerHandler[] {
  return ({ db, ulid, principal }) => {
    const ledger = createCostLedger({
      store: createSqliteLedgerStore({ db, ulid, localDay }),
      ownerId: principal.id,
      now: wiring.now,
      day: localDayWindow,
      // No caps until the settings resolver is wired in (#179): the ledger still reserves, settles and counts.
      policy: () => ({ capsFor: () => ({ global: {} }) }),
    });
    return [createReviewRunHandler({ engines: wiring.engines, ledger, now: wiring.now })];
  };
}
