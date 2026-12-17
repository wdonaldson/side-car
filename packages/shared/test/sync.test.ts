import { Value } from '@sinclair/typebox/value';
import { describe, expect, it } from 'vitest';
import { LIVE_PATH, LiveMessage, SYNC_STATES, SyncNowRequest, SyncNowResponse, SyncStatusResponse, routes } from '../src/index.js';

// F01 T018: the shapes of the sync routes and the live channel the UI is typed against.

describe('the sync routes', () => {
  it('are on the versioned API', () => {
    expect(routes.syncStatus).toMatchObject({ method: 'GET', path: '/api/v1/sync/status' });
    expect(routes.syncNow).toMatchObject({ method: 'POST', path: '/api/v1/sync/now' });
    expect(LIVE_PATH).toBe('/api/v1/live');
  });

  it('say every state the chip has, and nothing else', () => {
    const base = { sourceId: 'gh:github.com', displayName: 'github.com', lastGoodSyncAt: null, staleAgeMs: null };
    for (const state of SYNC_STATES) expect(Value.Check(SyncStatusResponse, { sources: [{ ...base, state }] })).toBe(true);
    expect(Value.Check(SyncStatusResponse, { sources: [{ ...base, state: 'asleep' }] })).toBe(false);
    expect(Value.Check(SyncStatusResponse, { sources: [{ ...base, state: 'synced', token: 'x' }] })).toBe(false);
  });

  it('take no source (all of them) or one, and answer started or joined', () => {
    expect(Value.Check(SyncNowRequest, {})).toBe(true);
    expect(Value.Check(SyncNowRequest, { sourceId: 'gh:github.com' })).toBe(true);
    expect(Value.Check(SyncNowRequest, { sourceId: '' })).toBe(false);
    expect(Value.Check(SyncNowResponse, { sources: [{ sourceId: 'a', outcome: 'started' }, { sourceId: 'b', outcome: 'joined' }] })).toBe(true);
    expect(Value.Check(SyncNowResponse, { sources: [{ sourceId: 'a', outcome: 'maybe' }] })).toBe(false);
  });
});

describe('the live channel messages', () => {
  it('carry keys and an event number, never data', () => {
    expect(Value.Check(LiveMessage, { type: 'hello', seq: 0 })).toBe(true);
    expect(Value.Check(LiveMessage, { type: 'invalidate', keys: ['sync.status'], seq: 7 })).toBe(true);
    expect(Value.Check(LiveMessage, { type: 'invalidate', keys: ['sync.status'], seq: 7, pr: { title: 'x' } })).toBe(false);
  });
});
