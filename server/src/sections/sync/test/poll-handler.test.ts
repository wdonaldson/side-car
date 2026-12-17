import type { JobRecord, Lease } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { CredentialUnavailable } from '../../credentials/index.js';
import { JobWaitError } from '../../storage/index.js';
import { CycleError, type Cycle, type CycleResult } from '../app/cycle.js';
import { createPollHandler, parsePollPayload, POLL_KIND, type PollPayload } from '../app/poll-handler.js';

// F01 T017: the `sync.poll` job. A recurring row re-arms itself one interval from now; a manual one runs once; a missing or refused
// credential makes the job wait; a source that was removed ends its row; a source out of budget is not asked before it may be.

const T0 = Date.UTC(2026, 11, 16, 12);
const INTERVAL = 5 * 60_000;
const SRC = 'gh:github.com';

interface Seen { completed: unknown[]; deferred: { reason: string; notBefore: number }[] }
function lease(payload: PollPayload, seen: Seen): Lease<PollPayload> {
  return {
    job: { id: 'J1', kind: POLL_KIND, payloadVersion: 1, payload, principal: { id: 'p', kind: 'local' }, state: 'running', attempt: 1, notBefore: T0, correlation: {} } as JobRecord<PollPayload>,
    heartbeat: () => Promise.resolve(),
    complete: (result) => { seen.completed.push(result); return Promise.resolve(); },
    fail: () => Promise.resolve(),
    defer: (reason, notBefore) => { seen.deferred.push({ reason, notBefore }); return Promise.resolve(); },
    wait: () => Promise.resolve(),
    skip: () => Promise.resolve(),
    attachChild: () => Promise.resolve(),
  };
}

const handlerFor = (run: Cycle['run']) => createPollHandler({ cycle: { run }, intervalMs: () => Promise.resolve(INTERVAL), now: () => T0 });
const ok: CycleResult = { state: 'ok', cycleId: 'C1', prsChanged: 2, events: 3, apiCalls: 5 };

describe('the poll job', () => {
  it('belongs to its source for the active-hours gate, unless a person asked for it', () => {
    const h = handlerFor(() => Promise.resolve(ok));
    expect(h.gate({ payload: { sourceId: SRC } } as JobRecord)).toEqual({ level: 'source', key: SRC });
    expect(h.gate({ payload: { sourceId: SRC, manual: true } } as JobRecord)).toBeNull();
  });

  it('runs one cycle and sets itself to run again one interval from now', async () => {
    const seen: Seen = { completed: [], deferred: [] };
    const triggers: string[] = [];
    await handlerFor((id, o) => { triggers.push(`${id}:${o.trigger}`); return Promise.resolve(ok); }).handle(lease({ sourceId: SRC }, seen), new AbortController().signal);
    expect(triggers).toEqual([`${SRC}:scheduled`]);
    expect(seen.deferred).toEqual([{ reason: 'next poll', notBefore: T0 + INTERVAL }]);
    expect(seen.completed).toEqual([]);
  });

  it('a manual poll runs once, as manual, and ends', async () => {
    const seen: Seen = { completed: [], deferred: [] };
    const triggers: string[] = [];
    await handlerFor((_id, o) => { triggers.push(o.trigger); return Promise.resolve(ok); }).handle(lease({ sourceId: SRC, manual: true }, seen), new AbortController().signal);
    expect(triggers).toEqual(['manual']);
    expect(seen.deferred).toEqual([]);
    expect(seen.completed).toHaveLength(1);
  });

  it('waits for the reset when the source is out of budget, never sooner than the interval', async () => {
    const seen: Seen = { completed: [], deferred: [] };
    const result: CycleResult = { state: 'partial', cycleId: 'C1', prsChanged: 0, events: 0, apiCalls: 1, reason: 'rate-limited', resumeAt: T0 + 20 * 60_000 };
    await handlerFor(() => Promise.resolve(result)).handle(lease({ sourceId: SRC }, seen), new AbortController().signal);
    expect(seen.deferred).toEqual([{ reason: 'partial: rate-limited', notBefore: T0 + 20 * 60_000 }]);
    const soon: CycleResult = { ...result, resumeAt: T0 + 60_000 };
    const again: Seen = { completed: [], deferred: [] };
    await handlerFor(() => Promise.resolve(soon)).handle(lease({ sourceId: SRC }, again), new AbortController().signal);
    expect(again.deferred[0]?.notBefore).toBe(T0 + INTERVAL);
  });

  it('waits for a credential that cannot be read, and says which and why', async () => {
    const seen: Seen = { completed: [], deferred: [] };
    const thrown = handlerFor(() => Promise.reject(new CredentialUnavailable('missing', 'Contoso token file')));
    await expect(thrown.handle(lease({ sourceId: SRC }, seen), new AbortController().signal)).rejects.toMatchObject({ reason: 'credential', message: 'The credential "Contoso token file" is unavailable: the file is missing.' });
    const reported = handlerFor(() => Promise.resolve({ state: 'failed', cycleId: 'C1', prsChanged: 0, events: 0, apiCalls: 0, reason: 'The credential "Contoso token file" is unavailable: the file is missing.', waitFor: 'credential' } as CycleResult));
    await expect(reported.handle(lease({ sourceId: SRC }, seen), new AbortController().signal)).rejects.toMatchObject({ reason: 'credential', message: expect.stringContaining('the file is missing') });
    expect(seen).toEqual({ completed: [], deferred: [] });
  });

  it('waits for a credential when there is none, and when the platform refuses the one it has', async () => {
    const seen: Seen = { completed: [], deferred: [] };
    const none = handlerFor(() => Promise.reject(new CycleError('no-credential', 'No credential is set up.')));
    await expect(none.handle(lease({ sourceId: SRC }, seen), new AbortController().signal)).rejects.toBeInstanceOf(JobWaitError);
    const refused = handlerFor(() => Promise.resolve({ state: 'failed', cycleId: 'C1', prsChanged: 0, events: 0, apiCalls: 1, reason: 'credential rejected', waitFor: 'credential' } as CycleResult));
    await expect(refused.handle(lease({ sourceId: SRC }, seen), new AbortController().signal)).rejects.toMatchObject({ reason: 'credential' });
    expect(seen.deferred).toEqual([]);
  });

  it('a failed poll is not a failed job: it says why and tries again next tick', async () => {
    const seen: Seen = { completed: [], deferred: [] };
    await handlerFor(() => Promise.reject(new Error('disk full'))).handle(lease({ sourceId: SRC }, seen), new AbortController().signal);
    expect(seen.deferred).toEqual([{ reason: 'poll failed: disk full', notBefore: T0 + INTERVAL }]);
  });

  it('ends its row when the source is gone', async () => {
    const seen: Seen = { completed: [], deferred: [] };
    await handlerFor(() => Promise.resolve({ state: 'gone' })).handle(lease({ sourceId: SRC }, seen), new AbortController().signal);
    expect(seen.completed).toEqual([{ gone: true }]);
    expect(seen.deferred).toEqual([]);
  });

  it('does not re-arm a job it was told to stop', async () => {
    const seen: Seen = { completed: [], deferred: [] };
    const stop = new AbortController();
    await handlerFor(() => { stop.abort(); return Promise.resolve(ok); }).handle(lease({ sourceId: SRC }, seen), stop.signal);
    expect(seen).toEqual({ completed: [], deferred: [] });
  });

  it('refuses a payload without a source', () => {
    expect(() => parsePollPayload({})).toThrow(/sourceId/);
    expect(() => parsePollPayload(null)).toThrow(/sourceId/);
    expect(parsePollPayload({ sourceId: SRC, manual: 'yes' })).toEqual({ sourceId: SRC });
  });
});
