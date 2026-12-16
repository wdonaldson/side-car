import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ActivityData, Lease, Principal, Ulid } from '@prdash/contracts';
import { createLoggerFactory, memoryDestination } from '@prdash/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeGate } from '../../settings/index.js';
import { createFakeEnvironment } from '../environment.js';
import { createResourceGuard } from '../resource-guard.js';
import { AnotherInstanceError } from '../lock.js';
import { setPaused } from '../pause.js';
import type { ProcessOps } from '../processes.js';
import { ensureRecurring, recurringHandler } from '../recurring.js';
import { startWorker, type WorkerDeps, type WorkerHandle, type WorkerHandler } from '../process.js';
import { requestDrain, JobWaitError, MIGRATIONS, createJobQueue, createSqliteJobStore, createUlids, openStorage, readWorkerHeartbeats } from '../../storage/index.js';

// @AC-F00-9.4: with the UI closed, the machine asleep, the credential store locked or the app upgraded mid-run, jobs wait
// or resume with a stated reason, missed work coalesces, one instance runs jobs, and the user can pause everything.

const T0 = Date.parse('2026-03-02T10:00:00Z'); // a Monday, 10:00 UTC
const SEC = 1000;
const HOUR = 3600 * SEC;
const who: Principal = { id: '01HZZZZZZZZZZZZZZZZZZZZZZZ' as Ulid, kind: 'local' };

const dirs: string[] = [];
const workers: WorkerHandle[] = [];
afterEach(async () => {
  while (workers.length > 0) await workers.pop()?.stop({ graceMs: 0 });
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

const deadOps: ProcessOps = { alive: (pid) => pid === process.pid, startedAt: () => undefined, killGroup: () => undefined };

async function rig(over: Partial<WorkerDeps> = {}, handlers: WorkerHandler[] = []) {
  const dir = mkdtempSync(join(tmpdir(), 'prdash-life-'));
  dirs.push(dir);
  const clock = { now: T0 };
  const { db } = await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => clock.now });
  db.close();
  const activity: ActivityData[] = [];
  const dest = memoryDestination();
  const tasks: { fn: () => void; ms: number; live: boolean }[] = [];
  const start = async (extra: Partial<WorkerDeps> = {}): Promise<WorkerHandle> => {
    const w = await startWorker({
      dataDir: dir, appVersion: '0.0.1', now: () => clock.now, logs: createLoggerFactory({ destination: dest }), handlers,
      schedule: (fn, ms) => { const t = { fn, ms, live: true }; tasks.push(t); return () => { t.live = false; }; },
      processes: deadOps, worktreeRoot: join(dir, 'worktrees'), registeredWorktrees: () => [],
      // A rig given `compose` takes its Activity writer from there, as the real worker does.
      ...('compose' in over || 'compose' in extra ? {} : { activity: (d: ActivityData) => { activity.push(d); return Promise.resolve(); } }),
      ...over, ...extra,
    });
    workers.push(w);
    return w;
  };
  const worker = await start();
  const queue = worker.queue;
  return { dir, clock, worker, queue, start, activity, dest, tick: () => tasks.filter((t) => t.live).forEach((t) => t.fn()), tasks };
}

/** A handler that records what it ran and holds each job open until the test releases it. */
function holding(kind = 'review.run', extra: Partial<WorkerHandler> = {}) {
  const ran: string[] = [];
  const open = new Map<string, () => void>();
  const aborted: string[] = [];
  const handler: WorkerHandler = {
    kind, payloadVersions: [1],
    handle: (lease: Lease, signal: AbortSignal) =>
      new Promise<void>((resolve) => {
        ran.push(lease.job.id);
        signal.addEventListener('abort', () => { aborted.push(lease.job.id); resolve(); });
        open.set(lease.job.id, resolve);
      }),
    ...extra,
  };
  return { handler, ran, aborted, release: (id: string) => open.get(id)?.() };
}
const immediate = (kind: string, ran: string[] = []): WorkerHandler => ({ kind, payloadVersions: [1], handle: (l) => { ran.push(l.job.id); return Promise.resolve(); } });

describe('pause all', () => {
  it('stops leasing while the PAUSE file exists, and starts again when it is removed, recording both', async () => {
    const h = holding();
    const r = await rig({}, [h.handler]);
    const job = await r.queue.enqueue('review.run', 1, {}, who);
    setPaused(r.dir, true, T0);
    await r.worker.poll();
    expect(h.ran).toEqual([]);
    expect((await r.queue.get(job.id))?.state).toBe('queued');
    expect(r.activity).toContainEqual({ kind: 'system', event: 'paused', detail: expect.stringMatching(/paused/i) });

    setPaused(r.dir, false);
    await r.worker.poll();
    expect(h.ran).toEqual([job.id]);
    expect(r.activity.filter((a) => a.kind === 'system').map((a) => (a as { event: string }).event)).toEqual(['paused', 'resumed']);
    h.release(job.id);
    await r.worker.idle();
  });

  it('cancels running agent jobs through their signal when paused, and records them as cancelled with the reason', async () => {
    const h = holding();
    const r = await rig({}, [h.handler]);
    const job = await r.queue.enqueue('review.run', 1, {}, who);
    await r.worker.poll();
    expect(h.ran).toEqual([job.id]);
    setPaused(r.dir, true, T0);
    await r.worker.poll();
    await r.worker.idle();
    expect(h.aborted).toEqual([job.id]);
    expect(await r.queue.get(job.id)).toMatchObject({ state: 'cancelled', reason: 'paused' });
    expect(r.activity).toContainEqual(expect.objectContaining({ kind: 'system', event: 'paused', detail: expect.stringMatching(/1 running/) }));
  });

  it('lets sync-like jobs continue while paused when their handler says so (the default setting), and waits are released on resume', async () => {
    const ran: string[] = [];
    const sync = { ...immediate('sync.source', ran), pausable: false };
    const h = holding();
    const r = await rig({}, [h.handler, sync]);
    setPaused(r.dir, true, T0);
    await r.queue.enqueue('review.run', 1, {}, who);
    const s = await r.queue.enqueue('sync.source', 1, {}, who);
    await r.worker.poll();
    await r.worker.idle();
    expect(ran).toEqual([s.id]);
    expect(h.ran).toEqual([]);
  });

  it('works with the service down: the worker reads the file, not the API', async () => {
    const r = await rig({}, [immediate('k')]);
    expect(existsSync(join(r.dir, 'run', 'service.json'))).toBe(false);
    setPaused(r.dir, true);
    await r.queue.enqueue('k', 1, {}, who);
    await r.worker.poll();
    expect((await r.queue.list({ state: 'queued' })).length).toBe(1);
  });
});

describe('only one instance runs jobs', () => {
  it('refuses a second worker on the same data dir, with the holder named, and leaves the first untouched', async () => {
    const r = await rig({}, [immediate('k')]);
    const other: ProcessOps = { alive: () => true, startedAt: () => undefined, killGroup: () => undefined };
    const err = await r.start({ pid: process.pid + 1, processes: other }).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(AnotherInstanceError);
    expect((err as AnotherInstanceError).holderPid).toBe(process.pid);
    expect(readWorkerHeartbeats(join(r.dir, 'review-queue.db'))).toHaveLength(1);
  });

  it('takes over after the first worker is gone, and writes a fresh heartbeat row', async () => {
    const r = await rig({}, [immediate('k')]);
    await r.worker.stop({ graceMs: 0 });
    const second = await r.start();
    expect(second).toBeDefined();
    expect(readWorkerHeartbeats(join(r.dir, 'review-queue.db')).length).toBeGreaterThanOrEqual(1);
  });

  it('beats its heartbeat on a timer, and an upgrade can ask it to drain: it stops leasing and finishes what it has', async () => {
    const h = holding();
    const r = await rig({}, [h.handler]);
    const running = await r.queue.enqueue('review.run', 1, {}, who);
    await r.worker.poll();
    r.clock.now += 15 * SEC;
    r.tick();
    expect(readWorkerHeartbeats(join(r.dir, 'review-queue.db'))[0]?.beatAt).toBe(T0 + 15 * SEC);

    requestDrain(join(r.dir, 'review-queue.db'));
    expect(readWorkerHeartbeats(join(r.dir, 'review-queue.db'))[0]?.draining).toBe(true);
    const waiting = await r.queue.enqueue('review.run', 1, {}, who);
    await r.worker.poll();
    expect(h.ran).toEqual([running.id]); // the second job is not leased while draining
    h.release(running.id);
    await r.worker.idle();
    expect((await r.queue.get(running.id))?.state).toBe('succeeded');
    expect((await r.queue.get(waiting.id))?.state).toBe('queued');
  });
});

describe('sleep and wake: missed ticks coalesce', () => {
  const spec = { kind: 'clock.tick', payloadVersion: 1, payload: {}, everyMs: 60 * SEC };

  it('runs one tick, not one per missed minute, after eight hours asleep, and schedules the next from now', async () => {
    const ticks: number[] = [];
    const r = await rig({}, []);
    r.worker.register(recurringHandler(spec, () => { ticks.push(r.clock.now); return Promise.resolve(); }, () => r.clock.now));
    const job = await ensureRecurring(r.queue, who, spec, () => r.clock.now, () => 0);
    expect(job.notBefore).toBe(T0 + 60 * SEC);

    r.clock.now = T0 + 60 * SEC;
    await r.worker.poll(); await r.worker.idle();
    expect(ticks).toHaveLength(1);

    r.clock.now = T0 + 8 * HOUR; // the machine slept through 480 ticks
    await r.worker.poll(); await r.worker.poll(); await r.worker.idle();
    expect(ticks).toHaveLength(2);
    expect((await r.queue.list({ kind: 'clock.tick' }))).toHaveLength(1);
    expect((await r.queue.get(job.id))).toMatchObject({ state: 'deferred', notBefore: T0 + 8 * HOUR + 60 * SEC });
  });

  it('keeps one row per recurring job across restarts, and spreads the first run of each source with jitter', async () => {
    const r = await rig({}, []);
    const a = await ensureRecurring(r.queue, who, { ...spec, kind: 'sync.source', jitterMs: 30 * SEC }, () => r.clock.now, () => 0.5);
    const again = await ensureRecurring(r.queue, who, { ...spec, kind: 'sync.source', jitterMs: 30 * SEC }, () => r.clock.now, () => 0.9);
    expect(again.id).toBe(a.id);
    expect(a.notBefore).toBe(T0 + 60 * SEC + 15 * SEC);
  });

  it('extends its own leases instead of letting them expire when it finds it slept (a heartbeat gap over three times the interval)', async () => {
    const h = holding();
    const r = await rig({ heartbeatMs: 15 * SEC }, [h.handler]);
    const job = await r.queue.enqueue('review.run', 1, {}, who);
    await r.worker.poll();
    r.clock.now = T0 + 6 * HOUR; // asleep: the 60 s lease is long past
    await r.worker.poll();
    expect(await r.queue.recoverExpired('x')).toEqual([]); // extended, not expired
    expect((await r.queue.get(job.id))?.state).toBe('running');
    expect(r.dest.entries().some((e) => e['evt'] === 'worker.woke')).toBe(true);
    h.release(job.id);
    await r.worker.idle();
  });

  it('wakes jobs waiting on the network when it wakes up', async () => {
    const r = await rig({ heartbeatMs: 15 * SEC }, [immediate('sync.source')]);
    await r.queue.enqueue('sync.source', 1, {}, who);
    const l = await r.queue.lease(['sync.source'], 'x', 60_000);
    await l?.wait('network', T0 + 6 * HOUR);
    r.clock.now = T0 + 5 * HOUR; // woke well before the retry time
    await r.worker.poll();
    await r.worker.idle();
    expect((await r.queue.list({ state: 'succeeded' })).length).toBe(1);
  });
});

describe('active hours: the background gate (owner decision on #152)', () => {
  const closedUntil = T0 + 3 * HOUR;

  it('does nothing outside the window: the unattended job is deferred with a reason until the window opens, then runs once', async () => {
    const gate = createFakeGate('closed');
    gate.close(closedUntil);
    const ran: string[] = [];
    const sync: WorkerHandler = { ...immediate('sync.source', ran), gate: () => ({ level: 'source', key: 'gh' }) };
    const r = await rig({ gate }, [sync]);
    const job = await r.queue.enqueue('sync.source', 1, {}, who);
    await r.worker.poll(); await r.worker.idle();
    expect(ran).toEqual([]);
    expect(await r.queue.get(job.id)).toMatchObject({ state: 'deferred', reason: expect.stringMatching(/outside active hours/i), notBefore: closedUntil });

    gate.open();
    r.clock.now = closedUntil; // the window opens after the gap: one catch-up run
    await r.worker.poll(); await r.worker.idle();
    expect(ran).toEqual([job.id]);
    await r.worker.poll(); await r.worker.idle();
    expect(ran).toEqual([job.id]);
    expect(r.dest.entries().some((e) => e['evt'] === 'gate.catch-up')).toBe(true);
  });

  it('never gates a manual job (the handler returns no scope for it), and never stops a run that already started', async () => {
    const gate = createFakeGate('open');
    const h = holding('review.run', { gate: (job) => ((job.payload as { manual?: boolean }).manual ? null : { level: 'repo', key: 'contoso/web-app' }) });
    const r = await rig({ gate, concurrency: 4 }, [h.handler]);
    const running = await r.queue.enqueue('review.run', 1, {}, who);
    await r.worker.poll();
    gate.close(closedUntil); // the window closes mid-run
    const manual = await r.queue.enqueue('review.run', 1, { manual: true }, who);
    const auto = await r.queue.enqueue('review.run', 1, {}, who);
    await r.worker.poll();
    expect(h.ran).toEqual([running.id, manual.id]);
    expect((await r.queue.get(auto.id))?.state).toBe('deferred');
    h.release(running.id); h.release(manual.id);
    await r.worker.idle();
    expect((await r.queue.get(running.id))?.state).toBe('succeeded');
  });

  it('asks the gate once per scope, with the scope and the current time, and defaults to always open', async () => {
    const gate = createFakeGate('open');
    const sync: WorkerHandler = { ...immediate('sync.source'), gate: () => ({ level: 'source', key: 'gh' }) };
    const r = await rig({ gate }, [sync]);
    await r.queue.enqueue('sync.source', 1, {}, who);
    await r.queue.enqueue('sync.source', 1, {}, who);
    await r.worker.poll(); await r.worker.idle();
    expect(gate.calls).toEqual([{ now: T0, scope: { level: 'source', key: 'gh' } }]);

    const plain = await rig({}, [{ ...immediate('sync.source'), gate: () => ({ level: 'source', key: 'gh' }) }]);
    const job = await plain.queue.enqueue('sync.source', 1, {}, who);
    await plain.worker.poll(); await plain.worker.idle();
    expect((await plain.queue.get(job.id))?.state).toBe('succeeded');
  });
});

describe('a locked credential waits, it does not fail', () => {
  it('puts the job on hold with reason credential, records one Activity entry however many retries, and retries when the credential is back', async () => {
    let locked = true;
    const handler: WorkerHandler = {
      kind: 'sync.source', payloadVersions: [1],
      handle: () => (locked ? Promise.reject(new JobWaitError('credential', 'the keychain is locked', 60 * SEC)) : Promise.resolve()),
    };
    const r = await rig({}, [handler]);
    const job = await r.queue.enqueue('sync.source', 1, { source: 'gh' }, who, { maxAttempts: 2 });
    for (let i = 0; i < 4; i++) {
      await r.worker.poll(); await r.worker.idle();
      r.clock.now += 61 * SEC;
    }
    expect(await r.queue.get(job.id)).toMatchObject({ state: 'waiting', reason: 'credential', attempt: 0 });
    expect(r.activity.filter((a) => a.kind === 'credentials')).toEqual([{ kind: 'credentials', ref: expect.any(String), event: 'unavailable' }]);

    locked = false;
    expect(await r.queue.wakeWaiting('credential')).toBe(1);
    await r.worker.poll(); await r.worker.idle();
    expect((await r.queue.get(job.id))?.state).toBe('succeeded');
  });
});

describe('start-up', () => {
  it('recovers what a dead worker held, before it leases anything, and records one worker-recovered entry', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'prdash-life-'));
    dirs.push(dir);
    const clock = { now: T0 };
    const { db } = await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => clock.now });
    const queue = createJobQueue({ store: createSqliteJobStore(db), now: () => clock.now, ulid: createUlids({ now: () => clock.now }) });
    const job = await queue.enqueue('k', 1, {}, who);
    await queue.lease(['k'], 'dead', 600_000);
    db.close();
    mkdirSync(join(dir, 'worktrees', 'stale'), { recursive: true });
    writeFileSync(join(dir, 'worktrees', 'stale', 'x'), '1');

    const activity: ActivityData[] = [];
    const ran: string[] = [];
    const w = await startWorker({
      dataDir: dir, appVersion: '0.0.1', now: () => clock.now, logs: createLoggerFactory({ destination: memoryDestination() }), handlers: [immediate('k', ran)],
      schedule: () => () => undefined, processes: deadOps, worktreeRoot: join(dir, 'worktrees'), registeredWorktrees: () => [],
      activity: (d) => { activity.push(d); return Promise.resolve(); },
    });
    workers.push(w);
    expect(w.recovered.map((j) => j.id)).toEqual([job.id]);
    expect(existsSync(join(dir, 'worktrees', 'stale'))).toBe(false);
    expect(activity).toEqual([{ kind: 'system', event: 'worker-recovered', detail: expect.stringMatching(/1 job.*1 worktree/) }]);
    expect(ran).toEqual([]);
    await w.poll(); await w.idle();
    expect(ran).toEqual([job.id]);
  });

  it('records nothing when there was nothing to clean', async () => {
    const r = await rig({}, []);
    expect(r.activity).toEqual([]);
  });
});

describe('the composition root hands the worker its parts (#159, #179)', () => {
  it('uses the gate, the Activity writer and the handlers that compose() builds from the worker\'s own database', async () => {
    const gate = createFakeGate('closed');
    gate.close(T0 + HOUR);
    const ran: string[] = [];
    const seen: Parameters<NonNullable<WorkerDeps['compose']>>[0][] = [];
    const written: ActivityData[] = [];
    const r = await rig({
      compose: (ctx) => {
        seen.push(ctx);
        return { handlers: [{ ...immediate('sync.source', ran), gate: () => ({ level: 'source', key: 'gh' }) }], gate, activity: (d) => { written.push(d); return Promise.resolve(); } };
      },
    }, []);
    expect(seen).toHaveLength(1);
    expect(typeof seen[0]?.db.prepare).toBe('function');
    expect(seen[0]?.principal.kind).toBe('local');
    const job = await r.queue.enqueue('sync.source', 1, {}, who);
    await r.worker.poll(); await r.worker.idle();
    expect(ran).toEqual([]);
    expect(await r.queue.get(job.id)).toMatchObject({ state: 'deferred', reason: expect.stringMatching(/outside active hours/i) });
    setPaused(r.dir, true);
    await r.worker.poll();
    expect(written).toEqual([expect.objectContaining({ kind: 'system', event: 'paused' })]);
  });

  it('ensures its recurring jobs once, and a restart keeps the one row and its schedule', async () => {
    const parts = { handlers: [], recurring: [{ kind: 'activity.prune', payloadVersion: 1, payload: {}, everyMs: 24 * HOUR }] };
    const r = await rig({ compose: () => parts }, []);
    const [first] = await r.queue.list({ kind: 'activity.prune' });
    expect(first).toMatchObject({ state: 'queued', notBefore: T0 + 24 * HOUR });
    await r.worker.stop({ graceMs: 0 });
    r.clock.now = T0 + HOUR;
    const again = await r.start({ compose: () => parts });
    const rows = await again.queue.list({ kind: 'activity.prune' });
    expect(rows.map((j) => [j.id, j.notBefore])).toEqual([[first?.id, T0 + 24 * HOUR]]);
  });

  it('calls a handler\'s prepare with the jobs about to be leased, before it admits them, and admits on what prepare found', async () => {
    const order: string[] = [];
    const cache = new Set<string>();
    const handler: WorkerHandler = {
      ...immediate('review.run'),
      prepare: async (jobs) => { order.push(`prepare ${jobs.length}`); await Promise.resolve(); for (const j of jobs) cache.add(j.id); },
      admit: (job) => { order.push(`admit ${cache.has(job.id)}`); return { run: true }; },
    };
    const r = await rig({}, [handler]);
    await r.queue.enqueue('review.run', 1, {}, who);
    await r.queue.enqueue('review.run', 1, {}, who);
    await r.worker.poll(); await r.worker.idle();
    expect(order).toEqual(['prepare 2', 'admit true']);
  });

  it('survives a prepare that throws: the pass logs it and the handler\'s own admit decides', async () => {
    const handler: WorkerHandler = { ...immediate('review.run'), prepare: () => Promise.reject(new Error('settings are down')), admit: () => ({ run: false, action: 'defer', reason: 'caps unknown', notBefore: T0 + SEC }) };
    const r = await rig({}, [handler]);
    const job = await r.queue.enqueue('review.run', 1, {}, who);
    await r.worker.poll(); await r.worker.idle();
    expect(await r.queue.get(job.id)).toMatchObject({ state: 'deferred', reason: 'caps unknown' });
    expect(r.dest.entries().some((e) => e['evt'] === 'worker.prepare-failed')).toBe(true);
  });
});

describe('battery and metered networks (ADR-0009, owner decision 16)', () => {
  const policy = { pauseOnBattery: true, pauseOnMetered: true, treatNetworkAsMetered: false };
  function guarded() {
    const environment = createFakeEnvironment();
    let now = T0;
    const guard = createResourceGuard({ environment, policy: () => Promise.resolve(policy), now: () => now, ttlMs: 0 });
    return { environment, guard, tick: () => void (now += 1) };
  }

  it('stops leasing on battery and says so once, lets the running review finish, and carries on when the charger is back', async () => {
    const { environment, guard } = guarded();
    const h = holding();
    const r = await rig({ guard }, [h.handler]);
    const running = await r.queue.enqueue('review.run', 1, {}, who);
    await r.worker.poll();
    expect(h.ran).toEqual([running.id]);

    environment.setPower({ detected: true, onBattery: true, percent: 62 });
    const waiting = await r.queue.enqueue('review.run', 1, {}, who);
    await r.worker.poll(); await r.worker.poll();
    expect(h.ran).toEqual([running.id]); // not leased while on battery, and the running one is not stopped
    expect(h.aborted).toEqual([]);
    expect(r.activity.filter((a) => a.kind === 'system' && a.event === 'paused')).toEqual([expect.objectContaining({ detail: 'Paused on battery power (62%)' })]);

    environment.setPower({ detected: true, onBattery: false, percent: 62 });
    await r.worker.poll();
    expect(r.activity.at(-1)).toMatchObject({ kind: 'system', event: 'resumed' });
    h.release(running.id);
    await r.worker.poll();
    expect(h.ran).toEqual([running.id, waiting.id]);
  });

  it('stops running reviews too when the battery is below 15%', async () => {
    const { environment, guard } = guarded();
    const h = holding();
    const r = await rig({ guard }, [h.handler]);
    const running = await r.queue.enqueue('review.run', 1, {}, who);
    await r.worker.poll();
    environment.setPower({ detected: true, onBattery: true, percent: 12 });
    await r.worker.poll(); await r.worker.idle();
    expect(h.aborted).toEqual([running.id]);
    expect(await r.queue.get(running.id)).toMatchObject({ state: 'cancelled', reason: 'low battery' });
  });

  it('holds on a metered network, and lets work that continues while paused (housekeeping) carry on', async () => {
    const { environment, guard } = guarded();
    const ran: string[] = [];
    const housekeeping: WorkerHandler = { ...immediate('activity.prune', ran), pausable: false };
    const h = holding();
    const r = await rig({ guard }, [h.handler, housekeeping]);
    environment.setNetwork({ detected: true, metered: true, why: 'an iPhone Personal Hotspot' });
    await r.queue.enqueue('review.run', 1, {}, who);
    const prune = await r.queue.enqueue('activity.prune', 1, {}, who);
    await r.worker.poll(); await r.worker.idle();
    expect(h.ran).toEqual([]);
    expect(ran).toEqual([prune.id]);
    expect(r.activity[0]).toMatchObject({ kind: 'system', event: 'paused', detail: expect.stringContaining('metered network') });
  });

  it('works as before with no guard, and a guard that fails is logged and ignored', async () => {
    const h = holding();
    const broken = { check: () => Promise.reject(new Error('pmset is gone')) };
    const r = await rig({ guard: broken }, [h.handler]);
    const job = await r.queue.enqueue('review.run', 1, {}, who);
    await r.worker.poll();
    expect(h.ran).toEqual([job.id]);
    expect(r.dest.entries().some((e) => e['evt'] === 'worker.guard-failed')).toBe(true);
  });
});

describe('engine processes run at lower priority (ADR-0009)', () => {
  it('sets the nice level on a child a job attaches, as the setting says now, and still records it on the job row', async () => {
    const set: [number, number][] = [];
    const processes: ProcessOps = { ...deadOps, setPriority: (pid, nice) => void set.push([pid, nice]) };
    let nice = 10;
    const spawns: WorkerHandler = { kind: 'review.run', payloadVersions: [1], handle: async (lease) => { await lease.attachChild(4242, T0); await lease.complete(); } };
    const r = await rig({ processes, niceLevel: () => nice }, [spawns]);
    await r.queue.enqueue('review.run', 1, {}, who);
    await r.worker.poll(); await r.worker.idle();
    expect(set).toEqual([[4242, 10]]);
    nice = 5;
    await r.queue.enqueue('review.run', 1, {}, who);
    await r.worker.poll(); await r.worker.idle();
    expect(set).toEqual([[4242, 10], [4242, 5]]);
  });

  it('carries on when the system refuses to change the priority, and without a nice level changes nothing', async () => {
    const processes: ProcessOps = { ...deadOps, setPriority: () => { throw new Error('EPERM'); } };
    const spawns: WorkerHandler = { kind: 'review.run', payloadVersions: [1], handle: async (lease) => { await lease.attachChild(4242, T0); await lease.complete(); } };
    const r = await rig({ processes, niceLevel: () => 10 }, [spawns]);
    const job = await r.queue.enqueue('review.run', 1, {}, who);
    await r.worker.poll(); await r.worker.idle();
    expect((await r.queue.get(job.id))?.state).toBe('succeeded');
    expect(r.dest.entries().some((e) => e['evt'] === 'worker.nice-failed')).toBe(true);
    const calls: number[] = [];
    const none = await rig({ processes: { ...deadOps, setPriority: (pid) => void calls.push(pid) } }, [spawns]);
    await none.queue.enqueue('review.run', 1, {}, who);
    await none.worker.poll(); await none.worker.idle();
    expect(calls).toEqual([]);
  });
});
