import type { JobHandler, JobRecord, Lease, ScopeRef } from '@prdash/contracts';
import type { Logger } from '@prdash/core';
import { credentialWait } from '../../credentials/index.js';
import { CancelRequestedError, JobWaitError, LeaseLostError } from '../../storage/index.js';
import { CycleError, type Cycle } from './cycle.js';

/**
 * The `sync.poll` job (plan D2): one recurring row per source. The worker leases it when it is due and the active-hours gate
 * lets it through; it runs one cycle and sets itself to run again one interval from now (from now, not from the last due time:
 * a night asleep is one poll, not a stampede). A manual poll ("Sync now", T018) is a row of its own with `manual: true`: it
 * skips the gate, runs once and ends.
 */
export const POLL_KIND = 'sync.poll';
export const POLL_PAYLOAD_VERSION = 1;

export interface PollPayload {
  sourceId: string;
  /** A person asked for it: bypass the gate, run once, do not re-arm. */
  manual?: boolean;
}

export interface PollHandlerDeps {
  cycle: Cycle;
  /** The resolved `sync.intervalMinutes`, in ms. Read each run, so a change takes effect at the next one. */
  intervalMs(): Promise<number>;
  now: () => number;
  log?: Logger;
}

/** What the worker needs of a handler: the contract's, plus the gate scope and whether a pause cancels it. */
export interface PollHandler extends JobHandler<PollPayload> {
  gate(job: JobRecord): ScopeRef | null;
  pausable: boolean;
}

export const parsePollPayload = (value: unknown): PollPayload => {
  const p = value as { sourceId?: unknown; manual?: unknown } | null;
  if (p === null || typeof p !== 'object' || typeof p.sourceId !== 'string' || p.sourceId === '') throw new Error('A sync.poll job needs a payload with a sourceId.');
  return { sourceId: p.sourceId, ...(p.manual === true ? { manual: true } : {}) };
};

export function createPollHandler(deps: PollHandlerDeps): PollHandler {
  const { cycle, now } = deps;
  const log = deps.log;
  return {
    kind: POLL_KIND,
    payloadVersions: [POLL_PAYLOAD_VERSION],
    // Sync keeps going while everything else is paused (by setting); the pause only holds new unattended work through the gate.
    pausable: true,
    gate(job) {
      const p = parsePollPayload(job.payload);
      return p.manual === true ? null : { level: 'source', key: p.sourceId };
    },
    async handle(lease: Lease<PollPayload>, signal: AbortSignal): Promise<void> {
      const { sourceId, manual } = parsePollPayload(lease.job.payload);
      let reason = 'next poll';
      let notBefore = now() + (await deps.intervalMs());
      try {
        const result = await cycle.run(sourceId, { trigger: manual === true ? 'manual' : 'scheduled', signal });
        if (result.state === 'gone') {
          // The source was removed: this row ends with it.
          await lease.complete({ gone: true });
          return;
        }
        if (result.waitFor === 'credential') {
          // A refused credential and one that cannot be read both wait; the second says which, in the credentials section's own fixed words.
          throw new JobWaitError('credential', result.reason !== undefined && result.reason !== 'credential rejected' ? result.reason : `The credential for ${sourceId} was refused.`);
        }
        if (result.state !== 'ok') reason = `${result.state}: ${result.reason ?? 'unknown'}`;
        if (result.resumeAt !== undefined) notBefore = Math.max(notBefore, result.resumeAt);
      } catch (e) {
        if (e instanceof JobWaitError || e instanceof CancelRequestedError || e instanceof LeaseLostError) throw e;
        if (e instanceof CycleError && e.code === 'no-credential') throw new JobWaitError('credential', e.message);
        const unreadable = credentialWait(e);
        if (unreadable !== undefined) throw unreadable;
        // A failed poll is not a failed job: the next tick is the retry.
        reason = `poll failed: ${e instanceof Error ? e.message : String(e)}`;
        log?.warn('poll.failed', { source: sourceId, error: reason });
      }
      if (signal.aborted) return;
      if (manual === true) await lease.complete({ reason });
      else await lease.defer(reason, notBefore);
    },
  };
}
