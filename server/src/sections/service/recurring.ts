import type { JobRecord, Lease, Principal } from '@prdash/contracts';
import { CancelRequestedError, JobWaitError, LeaseLostError, type JobQueueAdmin } from '../storage/index.js';
import type { WorkerHandler } from './process.js';

/**
 * Timers are job rows (ADR-0009): per-source poll, `clock.tick`, the digest, housekeeping. One row per recurring job,
 * re-armed by deferring it to `now + every` when a run ends, never to `previous + every`. After a night of sleep the
 * row is due once, runs once, and is re-armed from the wake-up time: missed ticks coalesce by construction, with no
 * replay and no stampede.
 */
export interface RecurringSpec {
  kind: string;
  payloadVersion: number;
  payload: unknown;
  everyMs: number;
  /** Spreads the first run of each source over 0 to this many ms, so a restart does not poll every source at once. */
  jitterMs?: number;
  /** Tells apart several rows of one kind (one per source). */
  id?: string;
}

export const recurringKey = (kind: string, id?: string): string => `recurring:${kind}${id === undefined ? '' : `:${id}`}`;

/** Makes sure the one row for this recurring job exists (joins it if it does: a restart keeps its schedule). */
export function ensureRecurring(queue: JobQueueAdmin, who: Principal, spec: RecurringSpec, now: () => number, random: () => number = Math.random): Promise<JobRecord> {
  const jitter = Math.floor((spec.jitterMs ?? 0) * random());
  return queue.enqueue(spec.kind, spec.payloadVersion, spec.payload, who, { dedupeKey: recurringKey(spec.kind, spec.id), notBefore: now() + spec.everyMs + jitter });
}

/**
 * A handler for a recurring job: runs `run`, then re-arms the row from the current time. A failed run is not a failed
 * job (the next tick is the retry): it re-arms with the error as the reason. Waits and cancels pass through.
 */
export function recurringHandler(spec: RecurringSpec, run: (lease: Lease, signal: AbortSignal) => Promise<void>, now: () => number, extra: Partial<WorkerHandler> = {}): WorkerHandler {
  return {
    kind: spec.kind,
    payloadVersions: [spec.payloadVersion],
    ...extra,
    async handle(lease, signal) {
      let reason = 'next tick';
      try {
        await run(lease, signal);
      } catch (e) {
        if (e instanceof JobWaitError || e instanceof CancelRequestedError || e instanceof LeaseLostError) throw e;
        reason = `last tick failed: ${e instanceof Error ? e.message : String(e)}`;
      }
      if (!signal.aborted) await lease.defer(reason, now() + spec.everyMs);
    },
  };
}
