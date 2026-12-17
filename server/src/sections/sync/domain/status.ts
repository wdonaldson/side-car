import type { SyncCycleRow } from '@prdash/contracts';
import type { SyncSourceStatus } from '@prdash/shared';

/**
 * Where one source's sync stands (FR-011), from its newest cycle and its newest good one. Pure: the Synced chip and the status
 * route read it, and `now` and the stale limit come in.
 */

/** A cycle still `running` after this long was left by a worker that died: it is not a poll in progress. */
export const RUNNING_STALE_MS = 15 * 60_000;
/** The last good sync is stale after this many polls were due and none finished well. */
export const STALE_AFTER_INTERVALS = 3;
/** Why a poll failed when the platform could not be reached (the network is down, the host is away): what the app shows is the cache. */
export const UNREACHABLE_REASON = 'platform unreachable';

export interface StatusInput {
  sourceId: string;
  displayName: string;
  /** The newest cycle, whatever its state. */
  latest: SyncCycleRow | undefined;
  /** The newest cycle that finished `ok`. */
  latestOk: SyncCycleRow | undefined;
  now: number;
  /** The age past which the last good sync is stale: `STALE_AFTER_INTERVALS` times the poll interval. */
  staleAfterMs: number;
}

export function syncSourceStatus(input: StatusInput): SyncSourceStatus {
  const { latest, latestOk, now } = input;
  const lastGoodSyncAt = latestOk?.finishedAt ?? null;
  const staleAgeMs = lastGoodSyncAt === null ? null : Math.max(0, now - lastGoodSyncAt);
  const base = { sourceId: input.sourceId, displayName: input.displayName, lastGoodSyncAt, staleAgeMs };

  if (latest?.state === 'running') {
    if (now - latest.startedAt < RUNNING_STALE_MS) return { ...base, state: 'syncing', startedAt: latest.startedAt };
    return { ...base, state: 'failed', reason: 'the last poll did not finish' };
  }
  if (latest?.state === 'partial') {
    return { ...base, state: 'partial', ...(latest.partialReason === null ? {} : { reason: latest.partialReason }), ...(latest.resumeAt === null ? {} : { resumeAt: latest.resumeAt }) };
  }
  // The platform cannot be reached: the cache is all there is, so say how old it is (AC-F01-3.2). With nothing cached it is a failure.
  if (latest?.state === 'failed' && latest.partialReason === UNREACHABLE_REASON && staleAgeMs !== null) return { ...base, state: 'stale', reason: UNREACHABLE_REASON };
  if (latest?.state === 'failed') return { ...base, state: 'failed', ...(latest.partialReason === null ? {} : { reason: latest.partialReason }) };
  if (staleAgeMs === null) return { ...base, state: 'never' };
  return { ...base, state: staleAgeMs > input.staleAfterMs ? 'stale' : 'synced' };
}
