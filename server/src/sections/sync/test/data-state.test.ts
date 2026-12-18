import type { SyncCycleRow } from '@prdash/contracts';
import type { SyncSourceStatus } from '@prdash/shared';
import { describe, expect, it } from 'vitest';
import { dataStateOf, type SourceFacts } from '../domain/data-state.js';
import { syncSourceStatus } from '../domain/status.js';

// F18 T036 (AC-F18-8.2, 8.3, 8.6): the one answer to "why is this empty?", from the sources, their sync state and what the cache holds.
// Unknown stays unknown: a count that could not be read is null, never 0, and a credential nobody has used yet is `unknown`, never `ok`.

const T0 = Date.UTC(2026, 11, 16, 12);
const MIN = 60_000;
const cycle = (over: Partial<SyncCycleRow> = {}): SyncCycleRow =>
  ({ id: 'C', sourceId: 'gh:a', startedAt: T0 - 2 * MIN, finishedAt: T0 - MIN, state: 'ok', partialReason: null, resumeAt: null, prsChanged: 1, events: 1, apiCalls: 3, rateRemaining: 4000, trigger: 'scheduled', correlationId: 'x', ...over });
const source = (id: string, latest: SyncCycleRow | undefined, latestOk: SyncCycleRow | undefined = latest?.state === 'ok' ? latest : undefined): SourceFacts => ({
  status: syncSourceStatus({ sourceId: id, displayName: id.replace(/^\w+:/, ''), latest, latestOk, now: T0, staleAfterMs: 15 * MIN }) as SyncSourceStatus,
  latest,
});

describe('the data state', () => {
  it('is no-source with no sources, and the open count is unknown', () => {
    expect(dataStateOf({ sources: [], openPrs: 0 })).toEqual({ phase: 'no-source', sources: [], openPrs: null });
  });

  it('is first-sync while every source has not finished a poll and nothing is cached', () => {
    const s = dataStateOf({ sources: [source('gh:a', undefined), source('ado:b', cycle({ state: 'running', finishedAt: null }), undefined)], openPrs: 0 });
    expect(s.phase).toBe('first-sync');
    expect(s.openPrs).toBeNull();
    expect(s.sources.map((x) => x.state).sort()).toEqual(['never', 'syncing']);
  });

  it('is problem when a source failed, naming the worst first, and a refused credential is said so', () => {
    const ok = cycle();
    const refused = cycle({ id: 'R', sourceId: 'gh:c', state: 'failed', partialReason: 'credential rejected' });
    const s = dataStateOf({ sources: [source('gh:a', ok), source('gh:c', refused, undefined)], openPrs: 3 });
    expect(s.phase).toBe('problem');
    expect(s.sources[0]).toMatchObject({ sourceId: 'gh:c', state: 'failed', reason: 'credential rejected', credential: 'refused' });
    expect(s.sources[1]).toMatchObject({ sourceId: 'gh:a', credential: 'ok' });
    expect(s.openPrs).toBe(3);
  });

  it('says a credential that could not be read is missing', () => {
    const missing = cycle({ state: 'failed', partialReason: 'The credential "token" is unavailable: the file is missing.' });
    const s = dataStateOf({ sources: [source('gh:a', missing, undefined)], openPrs: 0 });
    expect(s.sources[0]?.credential).toBe('missing');
    expect(s.phase).toBe('problem');
  });

  it('is problem for a partial source (rate limited), with when it may try again, and the credential is not blamed', () => {
    const limited = cycle({ state: 'partial', partialReason: 'rate-limited', resumeAt: T0 + 5 * MIN });
    const s = dataStateOf({ sources: [source('gh:a', limited, cycle())], openPrs: 2 });
    expect(s.phase).toBe('problem');
    expect(s.sources[0]).toMatchObject({ state: 'partial', resumeAt: T0 + 5 * MIN, credential: 'ok' });
  });

  it('is ready when every source has synced well, with the open count; stale is still ready', () => {
    const ok = cycle();
    expect(dataStateOf({ sources: [source('gh:a', ok)], openPrs: 4 })).toMatchObject({ phase: 'ready', openPrs: 4 });
    const old = cycle({ finishedAt: T0 - 60 * MIN });
    expect(dataStateOf({ sources: [source('gh:a', old)], openPrs: 4 }).phase).toBe('ready');
  });

  it('is ready with an unknown count when the cache could not be read', () => {
    expect(dataStateOf({ sources: [source('gh:a', cycle())], openPrs: null })).toMatchObject({ phase: 'ready', openPrs: null });
  });

  it('is ready, not first-sync, when one source synced and another has not yet (the PRs of the first are real)', () => {
    const s = dataStateOf({ sources: [source('gh:a', cycle()), source('ado:b', undefined)], openPrs: 5 });
    expect(s.phase).toBe('ready');
    expect(s.sources.find((x) => x.sourceId === 'ado:b')).toMatchObject({ state: 'never', credential: 'unknown' });
  });

  it('is ready while a source that synced before is syncing again (first-sync is only for a source that has never synced well)', () => {
    const running = cycle({ state: 'running', finishedAt: null });
    expect(dataStateOf({ sources: [source('gh:a', running, cycle({ finishedAt: T0 - 10 * MIN }))], openPrs: 2 }).phase).toBe('ready');
  });
});
