import type { CostEstimate, JobRecord, Lease, Principal, ReviewEngine, Ulid } from '@prdash/contracts';
import { createRegistry } from '@prdash/core';
import { createMockEngine } from '@prdash/mock-engine';
import { describe, expect, it } from 'vitest';
import { REVIEW_ENGINE_CONTRACT_VERSION } from '@prdash/contracts';
import { createCostLedger, type CapSet, type CostLedger } from '../domain/cost.js';
import { createReviewRunHandler, runIdFor, type ReviewRunDeps, type ReviewRunPayload } from '../app/review-run.js';
import { createBreaker, createMemoryBreakerStore, type Trip } from '../domain/breaker.js';
import { createJobQueue, createSqliteJobStore, createSqliteLedgerStore, createUlids, dispatchLease, openMemoryStorage } from '../../storage/index.js';

// @AC-F00-9.2: a run that was interrupted is recovered and charged exactly once (here against the mock engine and the
// SQLite ledger; the worker killed under PM2 is service/test/recovery.test.ts).

const USD = 1_000_000;
const DAY_START = Date.parse('2026-03-02T00:00:00Z');
const T0 = DAY_START + 10 * 3_600_000;
const OWNER = '01HZZZZZZZZZZZZZZZZZZZZZZZ';
const who: Principal = { id: OWNER as Ulid, kind: 'local' };

const scenario = (extra: object[] = []) => ({
  engine: {
    model: 'mock-model', stepMs: 0, rates: { inMicrosPerMTok: 3_000_000, outMicrosPerMTok: 15_000_000 },
    scripts: [
      { repo: 'contoso/web-app', number: 101, turns: 4, tokensPerTurn: { in: 10_000, out: 500 }, findings: [{ path: 'a.ts', line: 1, severity: 'info', title: 't', body: 'b' }] },
      { repo: 'contoso/web-app', number: 102, failure: 'usage-limit', turns: 2, resetsInMs: 3_600_000 },
      { repo: 'contoso/web-app', number: 103, failure: 'transient-error', turns: 2 },
      ...extra,
    ],
  },
});

const estimate: CostEstimate = { p50Micros: 0.1 * USD, p90Micros: 0.2 * USD, turnsP90: 5, wallMsP90: 60_000, basis: 'heuristic', sampleSize: 0, billing: 'api-key' };
const payload = (over: Partial<ReviewRunPayload> = {}): ReviewRunPayload => ({
  source: 'github-contoso', repo: 'contoso/web-app', number: 101, trigger: 'unattended', engineId: 'mock', model: 'mock-model', estimate, ...over,
});

function rig(caps: CapSet = {}, engineOverride?: ReviewEngine | null, extra: Partial<ReviewRunDeps> = {}) {
  const clock = { now: T0 };
  const db = openMemoryStorage();
  const ulid = createUlids({ now: () => clock.now });
  const queue = createJobQueue({ store: createSqliteJobStore(db), now: () => clock.now, ulid });
  const ledgerStore = createSqliteLedgerStore({ db, ulid, localDay: (at) => new Date(at).toISOString().slice(0, 10) });
  const ledger: CostLedger = createCostLedger({
    store: ledgerStore, ownerId: OWNER, now: () => clock.now, day: () => ({ start: DAY_START, end: DAY_START + 24 * 3_600_000 }),
    policy: () => ({ capsFor: () => ({ global: caps }) }),
  });
  const engines = createRegistry<ReviewEngine>({ contract: 'review-engine', hostVersion: REVIEW_ENGINE_CONTRACT_VERSION });
  if (engineOverride !== null) engines.register(engineOverride ?? createMockEngine({ scenario: scenario(), stepMs: 0 }));
  const handler = createReviewRunHandler({ engines, ledger, now: () => clock.now, ...extra });
  const rows = () => ledgerStore.read((tx) => tx.entries());
  const run = async (job: JobRecord, signal = new AbortController().signal): Promise<void> => {
    void job;
    const lease = await queue.lease(['review.run'], 'w', 60_000, handler.admit);
    if (lease) await dispatchLease(lease, handler, signal, { now: () => clock.now });
  };
  const enqueue = (p: ReviewRunPayload = payload()) => queue.enqueue('review.run', 1, p, who);
  return { queue, ledger, ledgerStore, handler, rows, run, enqueue, clock };
}

describe('the review run handler: reserve at lease, settle with completion', () => {
  it('reserves the P90 when it leases the job, runs the mock engine, and settles the real cost in the same transaction as completing the job', async () => {
    const r = rig();
    const job = await r.enqueue();
    await r.run(job);
    expect(await r.queue.get(job.id)).toMatchObject({ state: 'succeeded' });
    const rows = r.rows();
    expect(rows.map((x) => x.kind)).toEqual(['reserve', 'settle']);
    expect(rows[0]).toMatchObject({ runId: job.id, micros: 0.2 * USD, ownerId: OWNER, prKey: 'contoso/web-app#101', trigger: 'unattended', billing: 'api-key' });
    // 4 turns x (10k in at $3/M + 500 out at $15/M) = 4 x (30000 + 7500) micros
    expect(rows[1]).toMatchObject({ runId: job.id, kind: 'settle', micros: 150_000 });
    expect(r.ledger.status(job.id)).toBe('settled');
  });

  it('holds a run back with the ledger reason when a cap is in the way: deferred, nothing reserved, nothing run', async () => {
    const r = rig({ runsPerDay: 0 });
    const job = await r.enqueue();
    await r.run(job);
    expect(await r.queue.get(job.id)).toMatchObject({ state: 'deferred', reason: expect.stringMatching(/daily run cap/i), notBefore: DAY_START + 24 * 3_600_000 });
    expect(r.rows()).toEqual([]);
  });

  it('skips a run the caps can never allow, with the reason', async () => {
    const r = rig({ perRunMicros: 0.05 * USD });
    const job = await r.enqueue();
    await r.run(job);
    expect(await r.queue.get(job.id)).toMatchObject({ state: 'skipped', reason: expect.stringMatching(/per-run cap/i) });
  });

  it('lets a manual run go ahead where an unattended one would be held', async () => {
    const r = rig({ runsPerDay: 0 });
    const manual = await r.enqueue(payload({ trigger: 'manual', estimate: { ...estimate, billing: 'subscription', p90Micros: null, p50Micros: null } }));
    await r.run(manual);
    expect((await r.queue.get(manual.id))?.state).toBe('succeeded');
  });
});

describe('a worker that dies mid-run: recovered and charged exactly once @AC-F00-9.2', () => {
  it('reuses the reservation the dead run made instead of reserving again, and settles once', async () => {
    const r = rig();
    const job = await r.enqueue();
    // The first worker leased the job and reserved, then died before the engine finished.
    const dead = await r.queue.lease(['review.run'], 'dead', 60_000, r.handler.admit);
    expect(dead).not.toBeNull();
    expect(r.rows().map((x) => x.kind)).toEqual(['reserve']);

    const recovered = await r.queue.recoverHeld();
    expect(recovered.map((j) => [j.id, j.state, j.attempt])).toEqual([[job.id, 'queued', 1]]);
    await r.run(job);

    expect(await r.queue.get(job.id)).toMatchObject({ state: 'succeeded', attempt: 1 });
    expect(r.rows().map((x) => x.kind)).toEqual(['reserve', 'settle']);
    expect(r.ledger.snapshot({ source: 'github-contoso', repo: 'contoso/web-app' }).spentTodayMicros).toBe(150_000);
    await expect(dead?.complete()).rejects.toThrow(/no longer leased/);
    expect(r.rows().map((x) => x.kind)).toEqual(['reserve', 'settle']); // the dead worker's late settle changed nothing
  });

  it('settles and completes together: if the lease was lost, no charge is recorded by the old worker', async () => {
    const r = rig();
    const job = await r.enqueue();
    const lease = (await r.queue.lease(['review.run'], 'slow', 60_000, r.handler.admit)) as Lease;
    r.clock.now += 61_000;
    await r.queue.recoverExpired('x'); // the slow worker stalled; the job was handed on
    await dispatchLease(lease, r.handler, new AbortController().signal, { now: () => r.clock.now }); // its engine finishes late
    expect(r.rows().map((x) => x.kind)).toEqual(['reserve']);
    await r.run(job);
    expect(r.rows().map((x) => x.kind)).toEqual(['reserve', 'settle']);
  });

  it('keeps one reserve and one settle however many times the job is recovered before it finishes', async () => {
    const r = rig();
    const job = await r.enqueue();
    await r.queue.lease(['review.run'], 'd1', 60_000, r.handler.admit);
    await r.queue.recoverHeld();
    // Second interruption: the job is poison (ADR-0008) and is not run again; the reservation stays as the charge.
    await r.queue.lease(['review.run'], 'd2', 60_000, r.handler.admit);
    await r.queue.recoverHeld();
    expect(await r.queue.get(job.id)).toMatchObject({ state: 'failed' });
    expect(r.rows().map((x) => x.kind)).toEqual(['reserve']);
    expect(r.ledger.status(job.id)).toBe('open');
  });
});

describe('outcomes', () => {
  it('a transient engine error is charged, the job retries with a fresh run id, and the retry is its own charge', async () => {
    const r = rig();
    const job = await r.enqueue(payload({ number: 103 }));
    await r.run(job);
    expect(await r.queue.get(job.id)).toMatchObject({ state: 'queued', attempt: 1, reason: expect.stringMatching(/transient/) });
    expect(r.ledger.status(job.id)).toBe('settled');
    expect(runIdFor(r.ledger, job.id)).toBe(`${job.id}.2`);
    r.clock.now += 60_000;
    await r.run(job);
    expect(r.rows().filter((x) => x.kind === 'reserve').map((x) => x.runId)).toEqual([job.id, `${job.id}.2`]);
  });

  it('a plan usage limit pauses unattended work until the plan resets: the job is deferred to that time', async () => {
    const r = rig();
    const job = await r.enqueue(payload({ number: 102, estimate: { ...estimate, billing: 'subscription', p90Micros: null, p50Micros: null } }));
    await r.run(job);
    const after = await r.queue.get(job.id);
    expect(after).toMatchObject({ state: 'deferred', notBefore: T0 + 3_600_000 });
    expect(after?.reason).toMatch(/usage limit/i);
    expect(r.rows().some((x) => x.note === 'plan-limit')).toBe(true);
  });

  it('fails permanently, and gives the reservation back, when the engine is not installed', async () => {
    const r = rig({}, null);
    const job = await r.enqueue();
    await r.run(job);
    expect(await r.queue.get(job.id)).toMatchObject({ state: 'failed', reason: expect.stringMatching(/engine "mock" is not installed/i) });
    expect(r.rows().map((x) => x.kind)).toEqual(['reserve', 'release']);
  });

  it('stops on a cancel request, charges what the run used, and records the job as cancelled', async () => {
    const slow = createMockEngine({ scenario: scenario(), stepMs: 5, sleep: (ms, signal) => new Promise((res) => { const t = setTimeout(res, ms); signal.addEventListener('abort', () => { clearTimeout(t); res(); }); }) });
    const r = rig({}, slow);
    const job = await r.enqueue();
    const lease = (await r.queue.lease(['review.run'], 'w', 60_000, r.handler.admit)) as Lease;
    const abort = new AbortController();
    const done = dispatchLease(lease, r.handler, abort.signal, { now: () => r.clock.now });
    await r.queue.cancel(job.id, 'paused');
    abort.abort();
    await done;
    expect(await r.queue.get(job.id)).toMatchObject({ state: 'cancelled', reason: 'paused' });
    expect(r.rows().map((x) => x.kind)).toEqual(['reserve', 'settle']);
  });

  it('leaves the run open on a plain shutdown, so the next start finds the reservation and resumes it', async () => {
    const slow = createMockEngine({ scenario: scenario(), stepMs: 5, sleep: (ms, signal) => new Promise((res) => { const t = setTimeout(res, ms); signal.addEventListener('abort', () => { clearTimeout(t); res(); }); }) });
    const r = rig({}, slow);
    const job = await r.enqueue();
    const lease = (await r.queue.lease(['review.run'], 'w', 60_000, r.handler.admit)) as Lease;
    const abort = new AbortController();
    const done = dispatchLease(lease, r.handler, abort.signal, { now: () => r.clock.now });
    abort.abort();
    await done;
    expect(r.ledger.status(job.id)).toBe('open');
    expect(r.rows().map((x) => x.kind)).toEqual(['reserve']);
    expect((await r.queue.get(job.id))?.state).toBe('running');
  });
});

describe('the breaker: auto-review stops, a click does not (ADR-0015, #179)', () => {
  function breakerRig(maxFailures = 3) {
    const trips: Trip[] = [];
    const clock = { now: T0 };
    const breaker = createBreaker({ store: createMemoryBreakerStore(), now: () => clock.now, maxFailures: () => maxFailures });
    const r = rig({}, undefined, { breaker, onBreakerTrip: (t) => void trips.push(t) });
    return { ...r, breaker, trips };
  }

  it('trips after N failures in a row, records why, and holds the next unattended run with the reason', async () => {
    const r = breakerRig(2);
    const a = await r.enqueue(payload({ number: 103 }));
    await r.run(a);
    expect(r.breaker.status().open).toBe(false);
    r.clock.now += 60_000;
    await r.run(a); // the retry fails too
    expect(r.trips).toHaveLength(1);
    expect(r.trips[0]).toMatchObject({ kind: 'failures', reason: '2 runs failed in a row' });
    expect(r.breaker.status()).toMatchObject({ open: true });

    const next = await r.enqueue(payload({ number: 101 }));
    await r.run(next);
    expect(await r.queue.get(next.id)).toMatchObject({ state: 'deferred', reason: expect.stringMatching(/auto-review is stopped.*2 runs failed in a row.*prdash resume/i) });
    expect(r.rows().filter((x) => x.runId === next.id)).toEqual([]); // nothing reserved, nothing run
  });

  it('never holds a manual run, and a manual success does not close the breaker', async () => {
    const r = breakerRig(1);
    await r.run(await r.enqueue(payload({ number: 103 })));
    expect(r.breaker.status().open).toBe(true);
    const manual = await r.enqueue(payload({ number: 101, trigger: 'manual' }));
    await r.run(manual);
    expect((await r.queue.get(manual.id))?.state).toBe('succeeded');
    expect(r.breaker.status().open).toBe(true);
    expect(r.trips).toHaveLength(1);
  });

  it('trips on a run that cost more than 3 times its P90, in the same transaction that settles it', async () => {
    const r = breakerRig();
    const job = await r.enqueue(payload({ number: 101, estimate: { ...estimate, p90Micros: 40_000 } })); // costs 150,000 > 3 x 40,000
    await r.run(job);
    expect((await r.queue.get(job.id))?.state).toBe('succeeded');
    expect(r.trips).toHaveLength(1);
    expect(r.trips[0]).toMatchObject({ kind: 'cost-spike', reason: `run ${job.id} cost $0.15, more than 3 times its $0.04 estimate` });
  });

  it('counts a success as the end of a streak, and a plan-limit wait or a cancel as neither', async () => {
    const r = breakerRig(2);
    await r.run(await r.enqueue(payload({ number: 103 }))); // failure 1
    await r.run(await r.enqueue(payload({ number: 102, estimate: { ...estimate, billing: 'subscription', p90Micros: null, p50Micros: null } }))); // plan limit: neutral
    expect(r.breaker.status().open).toBe(false);
    await r.run(await r.enqueue(payload({ number: 101 }))); // success: streak over
    r.clock.now += 3_600_001;
    await r.run(await r.enqueue(payload({ number: 103 }))); // failure 1 again
    expect(r.breaker.status().open).toBe(false);
  });

  it('does not report a trip if the job’s transaction was lost: the lease went to someone else', async () => {
    const r = breakerRig(1);
    await r.enqueue(payload({ number: 103 }));
    const lease = (await r.queue.lease(['review.run'], 'slow', 60_000, r.handler.admit)) as Lease;
    r.clock.now += 61_000;
    await r.queue.recoverExpired('x');
    await dispatchLease(lease, r.handler, new AbortController().signal, { now: () => r.clock.now });
    expect(r.trips).toEqual([]);
    expect(r.breaker.status().open).toBe(false);
  });
});

describe('reading the caps ahead of the lease', () => {
  it('prepares the scopes of the jobs next in line, and holds a run whose caps have not been read, for a second', async () => {
    const prepared: string[][] = [];
    const ready = new Set<string>();
    const readiness = {
      prepare: (scopes: readonly { source: string; repo: string }[]) => { prepared.push(scopes.map((s) => s.repo)); for (const s of scopes) ready.add(s.repo); return Promise.resolve(); },
      ready: (s: { repo: string }) => ready.has(s.repo),
    };
    const r = rig({}, undefined, { readiness });
    const job = await r.enqueue();
    await r.run(job);
    expect(await r.queue.get(job.id)).toMatchObject({ state: 'deferred', reason: expect.stringMatching(/reading limits/i), notBefore: T0 + 1000 });
    expect(r.rows()).toEqual([]);

    await r.handler.prepare?.([await r.queue.get(job.id) as JobRecord]);
    expect(prepared).toEqual([['contoso/web-app']]);
    r.clock.now += 1000;
    await r.run(job);
    expect((await r.queue.get(job.id))?.state).toBe('succeeded');
  });
});
