import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ActivityData, BackgroundGate, Lease, Principal } from '@prdash/contracts';
import { CancelRequestedError, LeaseLostError, MIGRATIONS, createHeartbeatWriter, createJobQueue, createSqliteJobStore, createUlids, dispatchLease, openStorage, readPrincipalId, type Db } from '../storage/index.js';
import { alwaysOpen } from './background-gate.js';
import { startupCleanup } from './cleanup.js';
import { runDir } from './data-dir.js';
import { acquireLock } from './lock.js';
import { isPaused } from './pause.js';
import { realProcessOps } from './processes.js';
import { ensureRecurring } from './recurring.js';
import { createGateAdmission } from './worker-gate.js';
import { withNice } from './worker-nice.js';
import { describeRecovery } from './worker-recovery.js';
import { HEARTBEAT_MS, type WorkerDeps, type WorkerHandle, type WorkerHandler, type WorkerParts } from './worker-types.js';

/** The body of the worker's PM2 app (ADR-0008): `bin/worker.ts` only reads the environment and calls this. */

const everyReal = (fn: () => void, ms: number): (() => void) => {
  const t = setInterval(fn, ms);
  return () => clearInterval(t);
};

const MAX_CONCURRENCY = 4;
const WAKE_FACTOR = 3;
const DEFAULT_LEASE_MS = 60_000;
const DEFAULT_GRACE_MS = 15_000;

export async function startWorker(deps: WorkerDeps): Promise<WorkerHandle> {
  const log = deps.logs.log('prdash:service:worker');
  const processes = deps.processes ?? realProcessOps;
  const pid = deps.pid ?? process.pid;
  const schedule = deps.schedule ?? everyReal;
  const heartbeatMs = deps.heartbeatMs ?? HEARTBEAT_MS;
  const leaseMs = deps.leaseMs ?? DEFAULT_LEASE_MS;
  const concurrency = Math.max(1, Math.min(deps.concurrency ?? 1, MAX_CONCURRENCY));
  const now = deps.now;
  // What compose() built; filled in once the database is open, read later by the gate and the Activity writer.
  const composed: { parts?: WorkerParts } = {};
  const gate = (): BackgroundGate => deps.gate ?? composed.parts?.gate ?? alwaysOpen;
  const note = (data: ActivityData): void => void (deps.activity ?? composed.parts?.activity)?.(data).catch((e: unknown) => log.warn('activity.failed', { error: e instanceof Error ? e.message : String(e) }));

  // One worker per data dir. A second one throws AnotherInstanceError; the bin exits with EXIT_ANOTHER_INSTANCE.
  mkdirSync(runDir(deps.dataDir), { recursive: true });
  const lock = acquireLock({ path: join(runDir(deps.dataDir), 'worker.lock'), name: 'worker', pid, processes, now });
  let db: Db;
  try {
    // The launcher migrated the database before PM2 started this process; a worker never migrates.
    ({ db } = await openStorage({ dataDir: deps.dataDir, migrations: MIGRATIONS, appVersion: deps.appVersion, now, migrate: false, logs: deps.logs }));
  } catch (e) {
    lock.release();
    throw e;
  }
  const ulid = createUlids({ now });
  const queue = createJobQueue({ store: createSqliteJobStore(db), now, ulid });
  const principal: Principal = { id: readPrincipalId(db), kind: 'local' };
  const worktreeRoot = deps.worktreeRoot ?? join(deps.dataDir, 'worktrees');
  const parts = deps.compose?.({ db, ulid, principal, logs: deps.logs, dataDir: deps.dataDir, worktreeRoot, inUseWorktrees: () => deps.registeredWorktrees?.() ?? [] });
  if (parts) composed.parts = parts;
  const handlers = [...(deps.handlers ?? []), ...(deps.handlerFactory?.({ db, ulid, principal }) ?? []), ...(parts?.handlers ?? [])];

  // Start-up cleanup, before anything is leased (ADR-0009).
  const cleanup = await startupCleanup({
    queue, processes, now, log,
    worktreeRoot,
    registeredWorktrees: deps.registeredWorktrees ?? (() => []),
    tempRoots: [join(deps.dataDir, 'tmp')],
  });
  const recovered = cleanup.recoveredJobs;
  log.info('worker.recovered', { count: recovered.length, jobs: recovered.map((j) => ({ id: j.id, state: j.state, attempt: j.attempt })) });
  const recoveryDetail = describeRecovery(cleanup);
  if (recoveryDetail !== '') note({ kind: 'system', event: 'worker-recovered', detail: recoveryDetail });

  for (const spec of parts?.recurring ?? []) await ensureRecurring(queue, principal, spec, now);

  const instanceId = ulid();
  const heartbeat = createHeartbeatWriter(db, now);
  heartbeat.register(instanceId, pid, deps.appVersion);

  interface Running { lease: Lease; handler: WorkerHandler; controller: AbortController; done: Promise<void> }
  const active = new Map<string, Running>();
  let lastPoll = now();
  let paused = isPaused(deps.dataDir);
  let stopped = false;
  let polling: Promise<void> | null = null;
  const byKind = (kind: string): WorkerHandler | undefined => handlers.find((h) => h.kind === kind);

  const beat = (): void => {
    heartbeat.beat(instanceId);
    for (const run of active.values()) {
      run.lease.heartbeat().catch((e: unknown) => {
        if (e instanceof CancelRequestedError || e instanceof LeaseLostError) run.controller.abort();
        else log.warn('lease.heartbeat-failed', { job: run.lease.job.id, error: e instanceof Error ? e.message : String(e) });
      });
    }
  };
  const cancelBeat = schedule(beat, heartbeatMs);

  const { askGate, admit } = createGateAdmission({ queue, byKind, gate, now, log });


  function start(lease: Lease, rawHandler: WorkerHandler): void {
    const handler = withNice(rawHandler, deps.niceLevel ?? composed.parts?.niceLevel, processes, log);
    const controller = new AbortController();
    const entry: Running = { lease, handler, controller, done: Promise.resolve() };
    entry.done = dispatchLease(lease, handler, controller.signal, {
      now,
      onWaiting: (job, reason, first) => {
        log.info('job.waiting', { job: job.id, kind: job.kind, reason, first });
        if (first && reason === 'credential') note({ kind: 'credentials', ref: job.kind, event: 'unavailable' });
      },
    })
      .catch((e: unknown) => log.error('job.dispatch-failed', { job: lease.job.id, kind: lease.job.kind, error: e instanceof Error ? e.message : String(e) }))
      .finally(() => {
        active.delete(lease.job.id);
      });
    active.set(lease.job.id, entry);
  }

  async function pass(): Promise<void> {
    const t = now();
    // A gap over three heartbeats means the machine slept: keep our leases, and let waits that sleep may have cured retry.
    if (t - lastPoll > WAKE_FACTOR * heartbeatMs) {
      log.info('worker.woke', { gapMs: t - lastPoll, running: active.size });
      heartbeat.beat(instanceId);
      await Promise.all([...active.values()].map((r) => r.lease.heartbeat().catch(() => undefined)));
      await queue.wakeWaiting('network');
      await queue.wakeWaiting('power');
    }
    lastPoll = t;

    const nowPaused = isPaused(deps.dataDir);
    if (nowPaused && !paused) {
      const pausable = [...active.values()].filter((r) => r.handler.pausable !== false);
      for (const r of pausable) {
        await queue.cancel(r.lease.job.id, 'paused');
        r.controller.abort();
      }
      log.info('worker.paused', { cancelled: pausable.length });
      note({ kind: 'system', event: 'paused', detail: `Background work paused (PAUSE file): ${pausable.length} running ${pausable.length === 1 ? 'job' : 'jobs'} cancelled` });
    } else if (!nowPaused && paused) {
      await queue.wakeWaiting('paused');
      log.info('worker.resumed', {});
      note({ kind: 'system', event: 'resumed', detail: 'Background work resumed' });
    }
    paused = nowPaused;

    await composed.parts?.beforePass?.().catch((e: unknown) => log.warn('worker.before-pass-failed', { error: e instanceof Error ? e.message : String(e) }));

    if (stopped || heartbeat.isDraining(instanceId)) return;
    const kinds = handlers.filter((h) => !paused || h.pausable === false).map((h) => h.kind);
    if (kinds.length === 0) return;
    await askGate(kinds);
    while (active.size < concurrency) {
      const lease = await queue.lease(kinds, `worker-${instanceId}`, leaseMs, admit);
      if (!lease) break;
      const handler = byKind(lease.job.kind);
      if (handler) start(lease, handler);
    }
  }

  const poll = (): Promise<void> => {
    polling ??= pass().finally(() => {
      polling = null;
    });
    return polling;
  };
  const cancelPoll = schedule(() => void poll().catch((e: unknown) => log.error('worker.poll-failed', { error: e instanceof Error ? e.message : String(e) })), deps.pollMs ?? 1000);
  log.info('worker.started', { instanceId, pid, handlers: handlers.map((h) => h.kind) });

  const idle = async (): Promise<void> => {
    for (;;) {
      await polling;
      if (active.size === 0) return;
      await Promise.all([...active.values()].map((r) => r.done));
    }
  };

  return {
    recovered,
    cleanup,
    queue,
    register: (h) => void handlers.push(h),
    poll,
    idle,
    async stop(opts = {}) {
      if (stopped) return;
      stopped = true;
      cancelPoll();
      await polling;
      const grace = opts.graceMs ?? DEFAULT_GRACE_MS;
      const finished = Promise.all([...active.values()].map((r) => r.done));
      await Promise.race([finished, new Promise<void>((r) => setTimeout(r, grace))]);
      for (const r of active.values()) r.controller.abort(); // still running: the lease stays held and the next start recovers the job
      await Promise.race([finished, new Promise<void>((r) => setTimeout(r, 1000))]);
      cancelBeat();
      db.close();
      lock.release();
      log.info('worker.stopped', { instanceId });
    },
  };
}
