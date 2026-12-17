// Fictional statuses for the tests and stories of the Synced chip (Contoso and Acme only).
import { ApiError, type SyncSourceStatus, type SyncState } from '@prdash/shared';
import type { SyncApi } from './SyncChip.js';
import type { LiveSubscribe } from './live.js';

export const CHIP_NOW = Date.UTC(2026, 11, 16, 12, 0, 0);

export const status = (state: SyncState, over: Partial<SyncSourceStatus> = {}): SyncSourceStatus => {
  const good = state === 'never' ? null : CHIP_NOW - (state === 'stale' ? 40 * 60_000 : 4 * 60_000);
  return { sourceId: 'gh:github.com', displayName: 'github.com', state, lastGoodSyncAt: good, staleAgeMs: good === null ? null : CHIP_NOW - good, ...over };
};

export const PARTIAL = status('partial', { reason: 'rate limited', resumeAt: CHIP_NOW + 8 * 60_000 });
export const FAILED = status('failed', { reason: 'could not reach the host' });

export interface FakeSync {
  api: SyncApi;
  /** Replaces what the status route answers. */
  set(next: SyncSourceStatus[]): void;
  /** How many times each route was called. */
  calls: { status: number; now: number };
  /** The body of each Sync now call. */
  asked: unknown[];
  /** Tell the chip the service said the status changed. */
  push(keys: string[]): void;
  live: LiveSubscribe;
}

/** The status and Sync now routes of the service, faked. `onNow` runs when Sync now is called, to play what the poll does. */
export function fakeSync(initial: SyncSourceStatus[], opts: { onNow?: (set: (next: SyncSourceStatus[]) => void) => void; failNow?: boolean } = {}): FakeSync {
  let current = initial;
  const listeners = new Set<(keys: readonly string[]) => void>();
  const calls = { status: 0, now: 0 };
  const asked: unknown[] = [];
  const set = (next: SyncSourceStatus[]): void => {
    current = next;
  };
  return {
    api: {
      syncStatus: async () => {
        calls.status += 1;
        return { sources: current };
      },
      syncNow: async (body = {}) => {
        calls.now += 1;
        asked.push(body);
        if (opts.failNow === true) throw new ApiError(500, 'internal', 'The service could not queue the poll.');
        opts.onNow?.(set);
        return { sources: current.map((s) => ({ sourceId: s.sourceId, outcome: 'started' as const })) };
      },
    },
    set,
    calls,
    asked,
    push: (keys) => listeners.forEach((l) => l(keys)),
    live: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}
