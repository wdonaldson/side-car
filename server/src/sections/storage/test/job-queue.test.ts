import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JobHandler, JobQueue, Principal, Ulid } from '@prdash/contracts';
import { withCorrelation } from '@prdash/core';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryJobStore } from '../adapters/memory-job-store.js';
import { createSqliteJobStore } from '../adapters/sqlite-job-store.js';
import { CancelRequestedError, JobWaitError, LeaseLostError, createJobQueue, defaultBackoff, dispatchLease } from '../domain/job-queue.js';
import type { JobStore } from '../domain/job-store.js';
import { createUlids } from '../domain/ulid.js';
import { STORAGE_V1 } from '../migrations/index.js';

// T061: the job queue (ADR-0008, ADR-0009): dedupe key, not_before, lease with expiry and heartbeat, attempts with
// backoff, payload version, dead-letter. The same behaviour is asserted over the in-memory store and SQLite.

const SECOND = 1000;
const T0 = Date.parse('2026-03-02T10:00:00Z');
const who: Principal = { id: '01HZZZZZZZZZZZZZZZZZZZZZZZ' as Ulid, kind: 'local' };

const dirs: string[] = [];
const dbs: Database.Database[] = [];
afterEach(() => {
  while (dbs.length > 0) dbs.pop()?.close();
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});
const sqliteDb = (path = ':memory:'): Database.Database => {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  dbs.push(db);
  return db;
};

const stores: Record<string, () => JobStore> = {
  memory: () => createMemoryJobStore(),
  sqlite: () => {
    const db = sqliteDb();
    db.exec(STORAGE_V1);
    return createSqliteJobStore(db);
  },
};

function make(store: JobStore, over: { backoff?: (attempt: number) => number } = {}) {
  const clock = { now: T0 };
  const queue = createJobQueue({ store, now: () => clock.now, ulid: createUlids({ now: () => clock.now }), ...over });
  return { queue, clock };
}

const lease = async (q: JobQueue, kinds: string[] = ['k'], owner = 'worker-1', ms = 60 * SECOND) => {
  const l = await q.lease(kinds, owner, ms);
  if (!l) throw new Error('expected a lease');
  return l;
};

describe.each(Object.entries(stores))('job queue over the %s store', (_name, makeStore) => {
  describe('enqueue', () => {
    it('queues a job with the defaults and round-trips the payload', async () => {
      const { queue } = make(makeStore());
      const job = await queue.enqueue('sync.source', 2, { sourceId: 'gh-1', nested: [1, 2] }, who);
      expect(job).toMatchObject({ kind: 'sync.source', payloadVersion: 2, payload: { sourceId: 'gh-1', nested: [1, 2] }, principal: who, state: 'queued', attempt: 0, notBefore: T0, correlation: {} });
      expect(job.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
      expect(await queue.get(job.id)).toEqual(job);
    });

    it('joins an open job with the same dedupe key instead of adding one', async () => {
      const { queue } = make(makeStore());
      const a = await queue.enqueue('k', 1, { n: 1 }, who, { dedupeKey: 'pr-1' });
      const b = await queue.enqueue('k', 1, { n: 2 }, who, { dedupeKey: 'pr-1' });
      expect(b.id).toBe(a.id);
      expect(b.payload).toEqual({ n: 1 });
      expect(await queue.list({})).toHaveLength(1);
      const other = await queue.enqueue('k', 1, {}, who, { dedupeKey: 'pr-2' });
      expect(other.id).not.toBe(a.id);
      await queue.enqueue('k', 1, {}, who);
      await queue.enqueue('k', 1, {}, who);
      expect(await queue.list({})).toHaveLength(4);
    });

    it('lets a key be reused once its job has ended', async () => {
      const { queue } = make(makeStore());
      const a = await queue.enqueue('k', 1, {}, who, { dedupeKey: 'pr-1' });
      await (await lease(queue)).complete();
      const b = await queue.enqueue('k', 1, {}, who, { dedupeKey: 'pr-1' });
      expect(b.id).not.toBe(a.id);
      expect((await queue.get(a.id))?.state).toBe('succeeded');
    });

    it('remembers the correlation ids it was enqueued under', async () => {
      const { queue } = make(makeStore());
      const job = await withCorrelation({ eventId: 'ev-1', actionId: 'ac-1', reqId: 'not-kept' }, () => queue.enqueue('k', 1, {}, who));
      expect(job.correlation).toEqual({ eventId: 'ev-1', actionId: 'ac-1' });
      expect((await lease(queue)).job.correlation).toEqual({ eventId: 'ev-1', actionId: 'ac-1' });
    });
  });

  describe('lease and not_before', () => {
    it('returns null when nothing is ready, and only leases the kinds asked for', async () => {
      const { queue } = make(makeStore());
      expect(await queue.lease(['k'], 'w', 60 * SECOND)).toBeNull();
      await queue.enqueue('other', 1, {}, who);
      expect(await queue.lease(['k'], 'w', 60 * SECOND)).toBeNull();
      expect((await queue.lease(['k', 'other'], 'w', 60 * SECOND))?.job.kind).toBe('other');
    });

    it('waits for not_before, then runs the job', async () => {
      const { queue, clock } = make(makeStore());
      await queue.enqueue('k', 1, {}, who, { notBefore: T0 + 30 * SECOND });
      expect(await queue.lease(['k'], 'w', 60 * SECOND)).toBeNull();
      clock.now = T0 + 30 * SECOND - 1;
      expect(await queue.lease(['k'], 'w', 60 * SECOND)).toBeNull();
      clock.now = T0 + 30 * SECOND;
      expect(await queue.lease(['k'], 'w', 60 * SECOND)).not.toBeNull();
    });

    it('takes lower priority numbers first, then the earlier not_before, then the older job', async () => {
      const { queue, clock } = make(makeStore());
      const low = await queue.enqueue('k', 1, {}, who, { priority: 200 });
      clock.now += 1;
      const early = await queue.enqueue('k', 1, {}, who, { priority: 100, notBefore: T0 - 5 });
      clock.now += 1;
      const late = await queue.enqueue('k', 1, {}, who, { priority: 100 });
      clock.now += 1;
      const urgent = await queue.enqueue('k', 1, {}, who, { priority: 1 });
      const order: string[] = [];
      for (let i = 0; i < 4; i++) order.push((await lease(queue)).job.id);
      expect(order).toEqual([urgent.id, early.id, late.id, low.id]);
    });

    it('leases a job to one worker only: running, owned, expiring after the lease time', async () => {
      const { queue } = make(makeStore());
      await queue.enqueue('k', 1, {}, who);
      const l = await lease(queue, ['k'], 'worker-1', 60 * SECOND);
      expect(l.job.state).toBe('running');
      expect(await queue.lease(['k'], 'worker-2', 60 * SECOND)).toBeNull();
      expect((await queue.get(l.job.id))?.state).toBe('running');
    });

    it('does not hand the same job to two connections on one database file', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'prdash-queue-'));
      dirs.push(dir);
      const path = join(dir, 'q.db');
      const a = sqliteDb(path);
      a.exec(STORAGE_V1);
      const b = sqliteDb(path);
      const clock = { now: T0 };
      const ulid = createUlids({ now: () => clock.now });
      const service = createJobQueue({ store: createSqliteJobStore(a), now: () => clock.now, ulid });
      const worker1 = createJobQueue({ store: createSqliteJobStore(b), now: () => clock.now, ulid });
      const worker2 = createJobQueue({ store: createSqliteJobStore(a), now: () => clock.now, ulid });
      for (let i = 0; i < 5; i++) await service.enqueue('k', 1, { i }, who);
      const got: string[] = [];
      for (let i = 0; i < 6; i++) {
        const l = await (i % 2 === 0 ? worker1 : worker2).lease(['k'], `w${i % 2}`, 60 * SECOND);
        if (l) got.push(l.job.id);
      }
      expect(got).toHaveLength(5);
      expect(new Set(got).size).toBe(5);
    });
  });

  describe('the lease: heartbeat, expiry, exactly once', () => {
    it('extends the lease on a heartbeat', async () => {
      const { queue, clock } = make(makeStore());
      await queue.enqueue('k', 1, {}, who);
      const l = await lease(queue, ['k'], 'w1', 60 * SECOND);
      clock.now = T0 + 50 * SECOND;
      await l.heartbeat();
      clock.now = T0 + 100 * SECOND; // past the first expiry, inside the extended one
      expect(await queue.recoverExpired('w2')).toEqual([]);
      clock.now = T0 + 111 * SECOND;
      expect(await queue.recoverExpired('w2')).toHaveLength(1);
    });

    it('requeues an expired lease once with attempt + 1, and the old holder can no longer finish it', async () => {
      const { queue, clock } = make(makeStore());
      const job = await queue.enqueue('k', 1, {}, who);
      const old = await lease(queue, ['k'], 'w1', 60 * SECOND);
      clock.now = T0 + 61 * SECOND;
      const recovered = await queue.recoverExpired('w2');
      expect(recovered.map((j) => [j.id, j.state, j.attempt])).toEqual([[job.id, 'queued', 1]]);
      await expect(old.complete()).rejects.toBeInstanceOf(LeaseLostError);
      await expect(old.heartbeat()).rejects.toBeInstanceOf(LeaseLostError);
      const again = await lease(queue, ['k'], 'w2', 60 * SECOND);
      await again.complete();
      await expect(old.complete()).rejects.toBeInstanceOf(LeaseLostError);
      expect((await queue.get(job.id))?.state).toBe('succeeded');
    });

    it('fails a job that was interrupted a second time, as poison', async () => {
      const { queue, clock } = make(makeStore());
      const job = await queue.enqueue('k', 1, {}, who);
      await lease(queue);
      clock.now += 61 * SECOND;
      await queue.recoverExpired('w');
      await lease(queue);
      clock.now += 61 * SECOND;
      const second = await queue.recoverExpired('w');
      expect(second).toHaveLength(1);
      expect(await queue.get(job.id)).toMatchObject({ state: 'failed', reason: expect.stringMatching(/poison.*interrupted twice/i) });
    });

    it('leaves live leases and idle jobs alone, and finishes a cancelled one as cancelled', async () => {
      const { queue, clock } = make(makeStore());
      await queue.enqueue('k', 1, {}, who);
      const queued = await queue.enqueue('k', 1, {}, who);
      const live = await lease(queue);
      expect(await queue.recoverExpired('w2')).toEqual([]);
      await queue.cancel(live.job.id, 'no longer needed');
      clock.now += 61 * SECOND;
      const [done] = await queue.recoverExpired('w2');
      expect(done).toMatchObject({ id: live.job.id, state: 'cancelled' });
      expect((await queue.get(queued.id))?.state).toBe('queued');
    });
  });

  describe('outcomes, attempts and backoff', () => {
    it('completes, skips, defers and waits, each with its state and reason', async () => {
      const { queue, clock } = make(makeStore());
      for (let i = 0; i < 4; i++) await queue.enqueue('k', 1, { i }, who);
      const done = await lease(queue);
      const skipped = await lease(queue);
      const deferred = await lease(queue);
      const waiting = await lease(queue);
      await done.complete({ ok: true });
      await skipped.skip('draft PR');
      await deferred.defer('daily run cap reached', T0 + HOUR);
      await waiting.wait('credential', T0 + 5 * 60 * SECOND);
      expect(await queue.get(done.job.id)).toMatchObject({ state: 'succeeded' });
      expect(await queue.get(skipped.job.id)).toMatchObject({ state: 'skipped', reason: 'draft PR' });
      expect(await queue.get(deferred.job.id)).toMatchObject({ state: 'deferred', reason: 'daily run cap reached', notBefore: T0 + HOUR, attempt: 0 });
      expect(await queue.get(waiting.job.id)).toMatchObject({ state: 'waiting', reason: 'credential', notBefore: T0 + 5 * 60 * SECOND });
      expect(await queue.lease(['k'], 'w', 60 * SECOND)).toBeNull();
      clock.now = T0 + 5 * 60 * SECOND;
      expect((await lease(queue)).job.id).toBe(waiting.job.id);
      clock.now = T0 + HOUR;
      expect((await lease(queue)).job.id).toBe(deferred.job.id);
    });

    it('fails for good on a permanent error', async () => {
      const { queue } = make(makeStore());
      const job = await queue.enqueue('k', 1, {}, who);
      await (await lease(queue)).fail('bad payload', false);
      expect(await queue.get(job.id)).toMatchObject({ state: 'failed', reason: 'bad payload', attempt: 0 });
    });

    it('retries a transient failure after a backoff, and dead-letters it after the last attempt', async () => {
      const { queue, clock } = make(makeStore(), { backoff: (attempt) => attempt * 10 * SECOND });
      const job = await queue.enqueue('k', 1, {}, who, { maxAttempts: 3 });

      await (await lease(queue)).fail('network down', true);
      expect(await queue.get(job.id)).toMatchObject({ state: 'queued', attempt: 1, reason: 'network down', notBefore: T0 + 10 * SECOND });
      expect(await queue.lease(['k'], 'w', 60 * SECOND)).toBeNull();

      clock.now = T0 + 10 * SECOND;
      await (await lease(queue)).fail('network down', true);
      expect(await queue.get(job.id)).toMatchObject({ state: 'queued', attempt: 2, notBefore: T0 + 10 * SECOND + 20 * SECOND });

      clock.now = T0 + 30 * SECOND;
      await (await lease(queue)).fail('network down', true);
      expect(await queue.get(job.id)).toMatchObject({ state: 'failed', attempt: 3, reason: expect.stringMatching(/network down.*gave up after 3 attempts/) });
      expect(await queue.list({ state: 'failed' })).toHaveLength(1);
      expect(await queue.lease(['k'], 'w', 60 * SECOND)).toBeNull();
    });

    it('has a default backoff that grows, is capped, and starts above zero', () => {
      const waits = [1, 2, 3, 4, 5, 10, 30].map(defaultBackoff);
      expect(waits[0]).toBeGreaterThan(0);
      expect([...waits].sort((a, b) => a - b)).toEqual(waits);
      expect(waits[waits.length - 1]).toBeLessThanOrEqual(15 * 60 * SECOND);
      expect(waits[1]).toBe((waits[0] as number) * 2);
    });
  });

  describe('work in the same transaction as the job (a cost reservation or settlement)', () => {
    it('runs the extra work with the state change, and drops both when the extra work throws', async () => {
      const { queue } = make(makeStore());
      const job = await queue.enqueue('k', 1, {}, who);
      const l = await lease(queue);
      const ran: string[] = [];
      await expect(l.complete(undefined, () => { ran.push('first'); throw new Error('ledger refused'); })).rejects.toThrow('ledger refused');
      expect((await queue.get(job.id))?.state).toBe('running');
      await l.complete({ ok: true }, () => { ran.push('second'); });
      expect(ran).toEqual(['first', 'second']);
      expect((await queue.get(job.id))?.state).toBe('succeeded');
    });

    it('does not run the extra work for a lease that was lost', async () => {
      const { queue, clock } = make(makeStore());
      await queue.enqueue('k', 1, {}, who);
      const old = await lease(queue);
      clock.now += 61 * SECOND;
      await queue.recoverExpired('w2');
      let ran = false;
      await expect(old.fail('x', true, () => { ran = true; })).rejects.toBeInstanceOf(LeaseLostError);
      expect(ran).toBe(false);
    });

    it('lets admit decide for each candidate: defer and skip are recorded, the first admitted job is leased', async () => {
      const { queue } = make(makeStore());
      const a = await queue.enqueue('k', 1, { n: 'a' }, who, { priority: 1 });
      const b = await queue.enqueue('k', 1, { n: 'b' }, who, { priority: 2 });
      const c = await queue.enqueue('k', 1, { n: 'c' }, who, { priority: 3 });
      const seen: string[] = [];
      const l = await queue.lease(['k'], 'w', 60 * SECOND, (job) => {
        seen.push((job.payload as { n: string }).n);
        if (job.id === a.id) return { run: false, action: 'defer', reason: 'daily run cap reached', notBefore: T0 + HOUR };
        if (job.id === b.id) return { run: false, action: 'skip', reason: 'over the per-run cap' };
        return { run: true };
      });
      expect(l?.job.id).toBe(c.id);
      expect(seen).toEqual(['a', 'b', 'c']);
      expect(await queue.get(a.id)).toMatchObject({ state: 'deferred', reason: 'daily run cap reached', notBefore: T0 + HOUR });
      expect(await queue.get(b.id)).toMatchObject({ state: 'skipped', reason: 'over the per-run cap' });
    });

    it('leases nothing, and changes nothing, when admit throws', async () => {
      const { queue } = make(makeStore());
      const job = await queue.enqueue('k', 1, {}, who);
      await expect(queue.lease(['k'], 'w', 60 * SECOND, () => { throw new Error('ledger down'); })).rejects.toThrow('ledger down');
      expect((await queue.get(job.id))?.state).toBe('queued');
    });
  });

  describe('a restarted worker', () => {
    it('recovers every held lease at once, expired or not, because the single-instance lock proves no other worker is alive', async () => {
      const { queue } = make(makeStore());
      const job = await queue.enqueue('k', 1, {}, who);
      const old = await lease(queue, ['k'], 'dead-worker', 600 * SECOND);
      const recovered = await queue.recoverHeld();
      expect(recovered.map((j) => [j.id, j.state, j.attempt])).toEqual([[job.id, 'queued', 1]]);
      await expect(old.complete()).rejects.toBeInstanceOf(LeaseLostError);
      await lease(queue);
      await queue.recoverHeld();
      expect(await queue.get(job.id)).toMatchObject({ state: 'failed', reason: expect.stringMatching(/poison/) });
    });

    it('lists the engine processes held jobs started, so orphans can be found before recovery clears them', async () => {
      const { queue } = make(makeStore());
      const job = await queue.enqueue('k', 1, {}, who);
      const l = await lease(queue);
      await l.attachChild(4242, T0 - 5);
      expect(await queue.listChildren()).toEqual([{ jobId: job.id, pid: 4242, startedAt: T0 - 5 }]);
      await queue.recoverHeld();
      expect(await queue.listChildren()).toEqual([]);
    });

    it('wakes jobs waiting on a credential when it becomes available, and leaves other waits alone', async () => {
      const { queue } = make(makeStore());
      await queue.enqueue('k', 1, {}, who);
      await queue.enqueue('k', 1, {}, who);
      const cred = await lease(queue);
      const net = await lease(queue);
      await cred.wait('credential', T0 + HOUR);
      await net.wait('network', T0 + HOUR);
      expect(await queue.wakeWaiting('credential')).toBe(1);
      expect((await lease(queue)).job.id).toBe(cred.job.id);
      expect(await queue.lease(['k'], 'w', 60 * SECOND)).toBeNull();
    });

    it('lists what would be leased next, in order and without leasing it, so the gate can be asked first', async () => {
      const { queue, clock } = make(makeStore());
      const late = await queue.enqueue('k', 1, {}, who, { priority: 5 });
      const urgent = await queue.enqueue('k', 1, {}, who, { priority: 1 });
      await queue.enqueue('k', 1, {}, who, { notBefore: T0 + HOUR });
      await queue.enqueue('other', 1, {}, who);
      expect((await queue.peekReady(['k'], 10)).map((j) => j.id)).toEqual([urgent.id, late.id]);
      expect((await queue.peekReady(['k'], 1)).map((j) => j.id)).toEqual([urgent.id]);
      expect((await queue.get(urgent.id))?.state).toBe('queued');
      clock.now += HOUR;
      expect(await queue.peekReady(['k'], 10)).toHaveLength(3);
    });

    it('counts jobs by state for `prdash status`', async () => {
      const { queue } = make(makeStore());
      await queue.enqueue('k', 1, {}, who);
      await queue.enqueue('k', 1, {}, who);
      await (await lease(queue)).complete();
      await lease(queue);
      await queue.enqueue('k', 1, {}, who);
      expect(await queue.depth()).toMatchObject({ queued: 1, running: 1, succeeded: 1 });
    });
  });

  describe('cancel and supersede', () => {
    it('cancels an idle job at once and a running one by request', async () => {
      const { queue } = make(makeStore());
      const idle = await queue.enqueue('k', 1, {}, who);
      await queue.cancel(idle.id, 'user cancelled');
      expect(await queue.get(idle.id)).toMatchObject({ state: 'cancelled', reason: 'user cancelled' });

      const running = await queue.enqueue('k', 1, {}, who);
      const l = await lease(queue);
      expect(l.job.id).toBe(running.id);
      await queue.cancel(running.id, 'pause all');
      expect(await queue.get(running.id)).toMatchObject({ state: 'cancel_requested', reason: 'pause all' });
      await expect(l.heartbeat()).rejects.toBeInstanceOf(CancelRequestedError);
      await l.fail('stopped', false);
      expect(await queue.get(running.id)).toMatchObject({ state: 'cancelled', reason: 'pause all' });
    });

    it('records a result that finished before it noticed the cancel request', async () => {
      const { queue } = make(makeStore());
      const job = await queue.enqueue('k', 1, {}, who);
      const l = await lease(queue);
      await queue.cancel(job.id, 'late');
      await l.complete();
      expect((await queue.get(job.id))?.state).toBe('succeeded');
    });

    it('does nothing to a job that has ended, and refuses an unknown id', async () => {
      const { queue } = make(makeStore());
      const job = await queue.enqueue('k', 1, {}, who);
      await (await lease(queue)).complete();
      await queue.cancel(job.id, 'too late');
      expect((await queue.get(job.id))?.state).toBe('succeeded');
      await expect(queue.cancel('nope' as Ulid, 'x')).rejects.toThrow(/unknown job/i);
    });

    it('supersedes open jobs under a dedupe prefix, asks running ones to stop, and counts them', async () => {
      const { queue } = make(makeStore());
      const queued = await queue.enqueue('k', 1, {}, who, { dedupeKey: 'review:pr-1:aaa' });
      const running = await queue.enqueue('k', 1, {}, who, { dedupeKey: 'review:pr-1:bbb', priority: 1 });
      const l = await lease(queue);
      expect(l.job.id).toBe(running.id);
      const done = await queue.enqueue('k', 1, {}, who, { dedupeKey: 'review:pr-1:ccc', priority: 2 });
      await (await lease(queue)).complete();
      const elsewhere = await queue.enqueue('k', 1, {}, who, { dedupeKey: 'review:pr-2:aaa' });
      const lookalike = await queue.enqueue('k', 1, {}, who, { dedupeKey: 'review:pr-10:aaa' });

      expect(await queue.supersede('review:pr-1:', 'head moved')).toBe(2);
      expect(await queue.get(queued.id)).toMatchObject({ state: 'superseded', reason: 'head moved' });
      expect(await queue.get(running.id)).toMatchObject({ state: 'cancel_requested', reason: 'head moved' });
      expect((await queue.get(done.id))?.state).toBe('succeeded');
      expect((await queue.get(elsewhere.id))?.state).toBe('queued');
      expect((await queue.get(lookalike.id))?.state).toBe('queued');
      expect(await queue.supersede('review:pr-1:', 'again')).toBe(0);
    });

    it('treats a LIKE wildcard in the prefix as plain text', async () => {
      const { queue } = make(makeStore());
      const job = await queue.enqueue('k', 1, {}, who, { dedupeKey: 'a%b' });
      expect(await queue.supersede('%', 'x')).toBe(0);
      expect(await queue.supersede('a%', 'x')).toBe(1);
      expect((await queue.get(job.id))?.state).toBe('superseded');
    });
  });
});

const HOUR = 3600 * SECOND;

describe('dispatching a lease to a handler by payload version', () => {
  const handler = (versions: readonly number[], run: JobHandler['handle'] = () => Promise.resolve()): JobHandler => ({ kind: 'k', payloadVersions: versions, handle: run });

  async function setup(version: number) {
    const { queue } = make(createMemoryJobStore());
    const job = await queue.enqueue('k', version, { v: version }, who);
    return { queue, job, lease: await lease(queue) };
  }

  it('runs a handler that supports the version, and completes the job when it returns', async () => {
    const seen: unknown[] = [];
    const { queue, job, lease: l } = await setup(1);
    await dispatchLease(l, handler([2, 1], (x) => { seen.push(x.job.payload); return Promise.resolve(); }), new AbortController().signal);
    expect(seen).toEqual([{ v: 1 }]);
    expect((await queue.get(job.id))?.state).toBe('succeeded');
  });

  it('leaves a job the handler already settled as it settled it', async () => {
    const { queue, job, lease: l } = await setup(2);
    await dispatchLease(l, handler([2, 1], (x) => x.skip('nothing to do')), new AbortController().signal);
    expect((await queue.get(job.id))?.state).toBe('skipped');
  });

  it('fails a job older than the handler supports, naming the fix, without running it', async () => {
    let ran = false;
    const { queue, job, lease: l } = await setup(1);
    await dispatchLease(l, handler([3, 2], () => { ran = true; return Promise.resolve(); }), new AbortController().signal);
    expect(ran).toBe(false);
    expect(await queue.get(job.id)).toMatchObject({ state: 'failed', reason: expect.stringMatching(/payload version 1.*re-queue after upgrade/i) });
  });

  it('fails a job from a newer build than this one understands', async () => {
    const { queue, job, lease: l } = await setup(9);
    await dispatchLease(l, handler([2, 1]), new AbortController().signal);
    expect(await queue.get(job.id)).toMatchObject({ state: 'failed', reason: expect.stringMatching(/payload version 9.*newer/i) });
  });

  it('turns a thrown error into a transient failure with its message, and a lost lease into nothing', async () => {
    const { queue, job, lease: l } = await setup(1);
    await dispatchLease(l, handler([1], () => Promise.reject(new Error('socket hang up'))), new AbortController().signal);
    expect(await queue.get(job.id)).toMatchObject({ state: 'queued', attempt: 1, reason: 'socket hang up' });

    const { lease: lost } = await setup(1);
    await expect(dispatchLease(lost, handler([1], () => Promise.reject(new LeaseLostError('x' as Ulid))), new AbortController().signal)).resolves.toBeUndefined();
  });

  it('puts a job on hold, not into failure, when the handler cannot get a credential, and says so once', async () => {
    const { queue, job, lease: l } = await setup(1);
    const told: string[] = [];
    const wait = () => handler([1], () => Promise.reject(new JobWaitError('credential', 'the keychain is locked', 120_000)));
    await dispatchLease(l, wait(), new AbortController().signal, { now: () => T0, onWaiting: (_j, reason, first) => told.push(`${reason}:${first}`) });
    expect(await queue.get(job.id)).toMatchObject({ state: 'waiting', reason: 'credential', attempt: 0, notBefore: T0 + 120_000 });

    // The next try, after the backoff, finds it still locked: still waiting, and no second entry.
    const again = await queue.lease(['k'], 'w', 60 * SECOND);
    expect(again).toBeNull(); // not before the retry time
    const { queue: q2, lease: l2 } = await setup(1);
    await l2.wait('credential', T0);
    const l3 = await lease(q2);
    expect(l3.job.reason).toBe('credential');
    await dispatchLease(l3, wait(), new AbortController().signal, { now: () => T0, onWaiting: (_j, reason, first) => told.push(`${reason}:${first}`) });
    expect(told).toEqual(['credential:true', 'credential:false']);
    expect((await q2.get(l3.job.id))?.attempt).toBe(0);
  });

  it('records a cancel as cancelled when the handler stops on the abort signal, and leaves the job held on a plain shutdown', async () => {
    const stopper = handler([1], () => Promise.resolve());
    const aborted = new AbortController();
    aborted.abort();
    const { queue, lease: l } = await setup(1);
    await queue.cancel(l.job.id, 'paused');
    await dispatchLease(l, stopper, aborted.signal);
    expect(await queue.get(l.job.id)).toMatchObject({ state: 'cancelled', reason: 'paused' });

    const { queue: q2, lease: l2 } = await setup(1);
    await dispatchLease(l2, stopper, aborted.signal);
    expect((await q2.get(l2.job.id))?.state).toBe('running'); // shutdown: not settled; recovery requeues it
  });

  it('treats a cancel request raised by a heartbeat as a stop, not a failure', async () => {
    const { queue, lease: l } = await setup(1);
    await queue.cancel(l.job.id, 'pause all');
    await dispatchLease(l, handler([1], (x) => x.heartbeat()), new AbortController().signal);
    expect(await queue.get(l.job.id)).toMatchObject({ state: 'cancelled', reason: 'pause all' });
  });
});

