import { describe, expect, it } from 'vitest';
import { createBreaker, createKeyValueBreakerStore, createMemoryBreakerStore, SPIKE_FACTOR, type RunResult } from '../domain/breaker.js';

// ADR-0015 and issue #179: auto-review stops after a run costs more than 3x its P90, or after N failures in a row, and
// says why. The reason is for the Activity log; what it is not is a way to stop a click (manual runs are not gated here).

const USD = 1_000_000;
const T0 = Date.parse('2026-03-02T10:00:00Z');
const ok = (over: Partial<RunResult> = {}): RunResult => ({ runId: 'run-1', outcome: 'ok', costMicros: 0.1 * USD, p90Micros: 0.2 * USD, ...over });
const failed = (over: Partial<RunResult> = {}): RunResult => ok({ outcome: 'failed', ...over });

function rig(maxFailures = 3) {
  const store = createMemoryBreakerStore();
  const clock = { now: T0 };
  const breaker = createBreaker({ store, now: () => clock.now, maxFailures: () => maxFailures });
  return { breaker, store, clock };
}

describe('the breaker', () => {
  it('starts closed', () => {
    expect(rig().breaker.status()).toEqual({ open: false });
  });

  it('trips on a run that cost more than three times its P90, saying which run and the two figures', () => {
    const { breaker } = rig();
    expect(SPIKE_FACTOR).toBe(3);
    expect(breaker.record(ok({ costMicros: 0.6 * USD }))).toBeUndefined(); // exactly 3x is allowed
    const trip = breaker.record(ok({ runId: 'run-9', costMicros: 0.6 * USD + 1 }));
    expect(trip).toMatchObject({ kind: 'cost-spike', at: T0 });
    expect(trip?.reason).toBe('run run-9 cost $0.60, more than 3 times its $0.20 estimate');
    expect(breaker.status()).toEqual({ open: true, since: T0, reason: trip?.reason });
  });

  it('trips a failed run on cost too, and ignores the check when there is no dollar basis', () => {
    const a = rig();
    expect(a.breaker.record(failed({ costMicros: 1 * USD }))?.kind).toBe('cost-spike');
    const b = rig();
    expect(b.breaker.record(ok({ costMicros: null }))).toBeUndefined();
    expect(b.breaker.record(ok({ p90Micros: null, costMicros: 5 * USD }))).toBeUndefined();
    expect(b.breaker.record(ok({ p90Micros: 0, costMicros: 5 * USD }))).toBeUndefined();
    expect(b.breaker.status().open).toBe(false);
  });

  it('trips on N failures in a row, and a success in between starts the count again', () => {
    const { breaker } = rig(3);
    expect(breaker.record(failed())).toBeUndefined();
    expect(breaker.record(failed())).toBeUndefined();
    expect(breaker.record(ok())).toBeUndefined();
    expect(breaker.record(failed())).toBeUndefined();
    expect(breaker.record(failed())).toBeUndefined();
    const trip = breaker.record(failed());
    expect(trip).toMatchObject({ kind: 'failures', reason: '3 runs failed in a row' });
    expect(breaker.status()).toMatchObject({ open: true, reason: '3 runs failed in a row' });
  });

  it('reads N each time, so a changed setting applies to the next run', () => {
    let n = 5;
    const breaker = createBreaker({ store: createMemoryBreakerStore(), now: () => T0, maxFailures: () => n });
    for (let i = 0; i < 3; i++) expect(breaker.record(failed())).toBeUndefined();
    n = 4;
    expect(breaker.record(failed())?.kind).toBe('failures');
  });

  it('trips once: more bad runs while open change nothing and report no new trip', () => {
    const { breaker, clock } = rig(1);
    const first = breaker.record(failed());
    clock.now += 1000;
    expect(breaker.record(failed())).toBeUndefined();
    expect(breaker.status()).toEqual({ open: true, since: T0, reason: first?.reason });
  });

  it('closes on reset, starts its failure count over, and says whether it had been open', () => {
    const { breaker } = rig(2);
    breaker.record(failed());
    breaker.record(failed());
    expect(breaker.reset()).toEqual({ wasOpen: true, reason: '2 runs failed in a row' });
    expect(breaker.status()).toEqual({ open: false });
    expect(breaker.reset()).toEqual({ wasOpen: false });
    expect(breaker.record(failed())).toBeUndefined(); // 1 of 2, not 3 of 2
  });

  it('keeps its state in the store, so a restart finds it as it was', () => {
    const { breaker, store, clock } = rig(1);
    breaker.record(failed());
    const after = createBreaker({ store, now: () => clock.now + 60_000, maxFailures: () => 1 });
    expect(after.status()).toMatchObject({ open: true, since: T0 });
  });
});

describe('the key-value store behind it', () => {
  it('round-trips through a text key-value store, and reads garbage or nothing as closed', () => {
    const data = new Map<string, string>();
    const kv = { get: (k: string) => data.get(k), set: (k: string, v: string) => void data.set(k, v) };
    const store = createKeyValueBreakerStore(kv, 'agent-runner.breaker');
    expect(store.read()).toEqual({ trippedAt: null, reason: null, kind: null, consecutiveFailures: 0 });
    const state = { trippedAt: T0, reason: 'why', kind: 'failures' as const, consecutiveFailures: 3 };
    store.write(state);
    expect(store.read()).toEqual(state);
    data.set('agent-runner.breaker', '{not json');
    expect(store.read()).toEqual({ trippedAt: null, reason: null, kind: null, consecutiveFailures: 0 });
  });
});
