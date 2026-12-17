import type { SyncCycleRow } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { RUNNING_STALE_MS, UNREACHABLE_REASON, syncSourceStatus } from '../domain/status.js';

// F01 T018: what the Synced chip says (FR-011), from a source's newest cycle and its newest good one.

const T0 = Date.UTC(2026, 11, 16, 12);
const MIN = 60_000;
const STALE = 15 * MIN;

const cycle = (over: Partial<SyncCycleRow> = {}): SyncCycleRow =>
  ({ id: 'C', sourceId: 'gh:github.com', startedAt: T0 - 2 * MIN, finishedAt: T0 - MIN, state: 'ok', partialReason: null, resumeAt: null, prsChanged: 1, events: 1, apiCalls: 3, rateRemaining: 4000, trigger: 'scheduled', correlationId: 'x', ...over });
const status = (latest: SyncCycleRow | undefined, latestOk: SyncCycleRow | undefined, now = T0) =>
  syncSourceStatus({ sourceId: 'gh:github.com', displayName: 'github.com', latest, latestOk, now, staleAfterMs: STALE });

describe('the sync status of a source', () => {
  it('is never before a poll has finished', () => {
    expect(status(undefined, undefined)).toEqual({ sourceId: 'gh:github.com', displayName: 'github.com', state: 'never', lastGoodSyncAt: null, staleAgeMs: null });
  });

  it('is synced with the time since the last good poll', () => {
    const ok = cycle();
    expect(status(ok, ok)).toMatchObject({ state: 'synced', lastGoodSyncAt: T0 - MIN, staleAgeMs: MIN });
  });

  it('is stale, with its age, once three intervals have passed without a good poll', () => {
    const ok = cycle({ finishedAt: T0 - STALE - MIN });
    expect(status(ok, ok)).toMatchObject({ state: 'stale', staleAgeMs: STALE + MIN });
    expect(status(ok, ok, T0 - 2 * MIN)).toMatchObject({ state: 'synced' });
  });

  it('is syncing while a poll runs, and keeps the last good time', () => {
    const ok = cycle();
    expect(status(cycle({ state: 'running', finishedAt: null, startedAt: T0 - 5_000 }), ok)).toMatchObject({ state: 'syncing', startedAt: T0 - 5_000, lastGoodSyncAt: T0 - MIN });
  });

  it('does not call a poll that a dead worker left running a poll in progress', () => {
    const left = cycle({ state: 'running', finishedAt: null, startedAt: T0 - RUNNING_STALE_MS - 1 });
    expect(status(left, cycle())).toMatchObject({ state: 'failed', reason: 'the last poll did not finish' });
  });

  it('is partial with why and when the source may try again', () => {
    expect(status(cycle({ state: 'partial', partialReason: 'rate-limited', resumeAt: T0 + 20 * MIN }), cycle())).toMatchObject({ state: 'partial', reason: 'rate-limited', resumeAt: T0 + 20 * MIN });
  });

  it('is failed with why, and keeps the last good time', () => {
    expect(status(cycle({ state: 'failed', partialReason: 'credential rejected' }), cycle())).toMatchObject({ state: 'failed', reason: 'credential rejected', lastGoodSyncAt: T0 - MIN });
  });

  it('is stale, with its age and why, when the platform cannot be reached after a good sync: the cache is what is shown @AC-F01-3.2', () => {
    const ok = cycle({ finishedAt: T0 - 2 * MIN });
    expect(status(cycle({ state: 'failed', partialReason: UNREACHABLE_REASON }), ok)).toEqual({
      sourceId: 'gh:github.com', displayName: 'github.com', state: 'stale', lastGoodSyncAt: T0 - 2 * MIN, staleAgeMs: 2 * MIN, reason: UNREACHABLE_REASON,
    });
  });

  it('is failed, not stale, when the platform cannot be reached and nothing was ever synced', () => {
    expect(status(cycle({ state: 'failed', partialReason: UNREACHABLE_REASON }), undefined)).toMatchObject({ state: 'failed', reason: UNREACHABLE_REASON, lastGoodSyncAt: null });
  });

  it('is synced again once a poll finishes well after the network came back', () => {
    const back = cycle({ finishedAt: T0 - 1000 });
    expect(status(back, back)).toMatchObject({ state: 'synced', staleAgeMs: 1000 });
  });

  it('a skipped cycle changes nothing: the last good one still speaks', () => {
    const ok = cycle();
    expect(status(cycle({ state: 'skipped', finishedAt: T0 - 1000 }), ok)).toMatchObject({ state: 'synced', lastGoodSyncAt: T0 - MIN });
  });
});
