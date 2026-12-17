import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LOOPBACK_HOST, TOKEN_PARAM } from '@prdash/shared';
import type { ActivityData, BackgroundGate, GateDecision, JobAdmission, JobHandler, JobRecord, Lease, Principal, ScopeRef, Ulid } from '@prdash/contracts';
import type { LoggerFactory } from '@prdash/core';
import type { AddressInfo } from 'node:net';
import { buildApp, type AppOptions } from '../../app.js';
import { CancelRequestedError, LeaseLostError, MIGRATIONS, createHeartbeatWriter, createJobQueue, createSqliteJobStore, createUlids, dispatchLease, openStorage, readPrincipalId, type Db, type JobQueueAdmin } from '../storage/index.js';
import { alwaysOpen } from './background-gate.js';
import { startupCleanup, type CleanupReport } from './cleanup.js';
import { runDir, serviceInfoPath } from './data-dir.js';
import { describeDatabase } from './about-database.js';
import { createLaunchVerifier, removeToken, writeToken } from './launch-code.js';
import { assertNotNewer, checkDatabaseVersion } from './version-guard.js';
import { acquireLock } from './lock.js';
import { isPaused } from './pause.js';
import { realProcessOps, type ProcessOps } from './processes.js';
import type { ResourceGuard } from './resource-guard.js';
import { ensureRecurring, type RecurringSpec } from './recurring.js';

/** The bodies of the two PM2 apps (ADR-0008): `bin/service.ts` and `bin/worker.ts` only read the environment and call these. */


export const HEARTBEAT_MS = 15_000;

export interface WorkerHandler extends JobHandler {
  /**
   * The gate scope when this job is unattended work that must respect active hours (sync, an auto-review), or null for
   * a manual action, which never goes through the gate (owner decision on #152).
   */
  gate?(job: JobRecord): ScopeRef | null;
  /** The cost admission for a job about to start: reserve in the ledger, or defer or skip it with a reason. Runs in the lease transaction. */
  admit?(job: JobRecord): JobAdmission;
  /**
   * Called once per pass with the jobs of this kind that are next in line, before any of them is admitted. The place for
   * async lookups that `admit` (synchronous, inside the lease transaction) then reads: the settings resolver for the caps.
   * A throw is logged; `admit` must cope with an answer it was not given.
   */
  prepare?(jobs: readonly JobRecord[]): Promise<void>;
  /** False for work that continues while everything is paused (sync, by setting). Default true: pause cancels it. */
  pausable?: boolean;
}

/** What the composition root builds from the worker's own database connection. */
export interface WorkerParts {
  handlers: WorkerHandler[];
  /** The active-hours gate. Without one the worker is always open (tests only). */
  gate?: BackgroundGate;
  /** Where the worker's Activity entries go. */
  activity?: (data: ActivityData) => Promise<void>;
  /** Battery and metered-network pause. Without one the worker never holds for either. */
  guard?: ResourceGuard;
  /** The nice level for engine processes. */
  niceLevel?: () => number;
  /** Recurring jobs (the daily prune, a source's poll) to make sure exist; their handlers are in `handlers`. */
  recurring?: RecurringSpec[];
}

export interface WorkerDeps {
  dataDir: string;
  appVersion: string;
  now: () => number;
  logs: LoggerFactory;
  handlers?: WorkerHandler[];
  /** Handlers that need the worker's database (a cost ledger on the same connection as the queue, so settling joins the job's transaction). */
  handlerFactory?: (ctx: { db: Db; ulid: () => Ulid; principal: Principal }) => WorkerHandler[];
  /**
   * Builds the handlers, gate, Activity writer and recurring jobs on the worker's own database connection, so a ledger or
   * an Activity row written in a handler joins the job's transaction. `bin/worker.ts` is the one caller.
   */
  compose?: (ctx: { db: Db; ulid: () => Ulid; principal: Principal; logs: LoggerFactory; dataDir: string; worktreeRoot: string; inUseWorktrees: () => readonly string[] }) => WorkerParts;
  gate?: BackgroundGate;
  guard?: ResourceGuard;
  /** The nice level for engine processes (a child a job attaches), read each time. Without it, no priority is changed. */
  niceLevel?: () => number;
  /** Jobs run at once. Default 1, at most 4. */
  concurrency?: number;
  leaseMs?: number;
  heartbeatMs?: number;
  pollMs?: number;
  /** Runs `fn` every `ms` and returns a function that stops it. Replaced in tests. */
  schedule?: (fn: () => void, ms: number) => () => void;
  processes?: ProcessOps;
  pid?: number;
  worktreeRoot?: string;
  registeredWorktrees?: () => readonly string[];
  /** Where the worker's Activity entries go (`system: paused`, `worker-recovered`, a locked credential). */
  activity?: (data: ActivityData) => Promise<void>;
}

export interface WorkerHandle {
  /** Jobs a dead worker held, put back on the queue (or failed as poison) at start-up. */
  recovered: JobRecord[];
  cleanup: CleanupReport;
  queue: JobQueueAdmin;
  register(handler: WorkerHandler): void;
  /** One scheduling pass: pause, wake, drain and gate checks, then leases up to the concurrency. The timer calls it. */
  poll(): Promise<void>;
  /** Resolves when no job is running. */
  idle(): Promise<void>;
  /** Stops leasing, lets running jobs finish for `graceMs`, aborts the rest (their leases are recovered on the next start), releases the lock. */
  stop(opts?: { graceMs?: number }): Promise<void>;
}

const everyReal = (fn: () => void, ms: number): (() => void) => {
  const t = setInterval(fn, ms);
  return () => clearInterval(t);
};

const MAX_CONCURRENCY = 4;
const WAKE_FACTOR = 3;
const DEFAULT_LEASE_MS = 60_000;
const DEFAULT_GRACE_MS = 15_000;
const HOUR_MS = 3_600_000;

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
  const cleaned = [
    recovered.length > 0 && `${recovered.length} job${recovered.length === 1 ? '' : 's'} recovered`,
    cleanup.killedOrphans.length > 0 && `${cleanup.killedOrphans.length} orphan process${cleanup.killedOrphans.length === 1 ? '' : 'es'} stopped`,
    cleanup.removedWorktrees.length > 0 && `${cleanup.removedWorktrees.length} worktree${cleanup.removedWorktrees.length === 1 ? '' : 's'} removed`,
    cleanup.removedTemp.length > 0 && `${cleanup.removedTemp.length} temp folder${cleanup.removedTemp.length === 1 ? '' : 's'} removed`,
  ].filter((x): x is string => typeof x === 'string');
  if (cleaned.length > 0) note({ kind: 'system', event: 'worker-recovered', detail: cleaned.join(', ') });

  for (const spec of parts?.recurring ?? []) await ensureRecurring(queue, principal, spec, now);

  const instanceId = ulid();
  const heartbeat = createHeartbeatWriter(db, now);
  heartbeat.register(instanceId, pid, deps.appVersion);

  interface Running { lease: Lease; handler: WorkerHandler; controller: AbortController; done: Promise<void> }
  const active = new Map<string, Running>();
  let lastPoll = now();
  let paused = isPaused(deps.dataDir);
  let held: 'battery' | 'metered' | null = null;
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

  /**
   * The gate's answers for this pass, by scope key. The gate is asked (async) before the lease, for the jobs that are next
   * in line; the lease transaction itself is synchronous and only reads the answers.
   */
  let decisions = new Map<string, GateDecision>();
  async function askGate(kinds: readonly string[]): Promise<void> {
    decisions = new Map();
    const next = await queue.peekReady(kinds, 25);
    const wanted = new Map<WorkerHandler, JobRecord[]>();
    for (const job of next) {
      const handler = byKind(job.kind);
      if (handler?.prepare) wanted.set(handler, [...(wanted.get(handler) ?? []), job]);
    }
    for (const [handler, jobs] of wanted) {
      await handler.prepare?.(jobs).catch((e: unknown) => log.warn('worker.prepare-failed', { kind: handler.kind, error: e instanceof Error ? e.message : String(e) }));
    }
    for (const job of next) {
      const scope = byKind(job.kind)?.gate?.(job);
      if (!scope || decisions.has(scope.key)) continue;
      const decision = await gate().allow(now(), scope);
      decisions.set(scope.key, decision);
      if (decision.allowed && decision.catchUp) log.info('gate.catch-up', { scope: scope.key });
    }
  }

  /** Gate first (active hours), then the handler's own admission (cost). Both run inside the lease transaction. */
  const admit = (job: JobRecord): JobAdmission => {
    const handler = byKind(job.kind);
    if (!handler) return { run: false, action: 'skip', reason: `no handler for ${job.kind}` };
    const scope = handler.gate?.(job);
    if (scope) {
      const decision = decisions.get(scope.key);
      if (decision === undefined) return { run: false, action: 'defer', reason: 'checking active hours', notBefore: now() + 1000 }; // queued since the gate was asked
      if (!decision.allowed) return { run: false, action: 'defer', reason: 'outside active hours', notBefore: decision.until ?? now() + HOUR_MS };
    }
    return handler.admit?.(job) ?? { run: true };
  };

  /** Engine processes run at lower priority (ADR-0009): a child a job attaches is niced as it is recorded. */
  const withNice = (handler: WorkerHandler): WorkerHandler => {
    const level = deps.niceLevel ?? composed.parts?.niceLevel;
    if (level === undefined || processes.setPriority === undefined) return handler;
    return {
      ...handler,
      handle: (lease, signal) =>
        handler.handle(
          {
            ...lease,
            attachChild: (pid, startedAt) => {
              try {
                processes.setPriority?.(pid, level());
              } catch (e) {
                log.warn('worker.nice-failed', { pid, error: e instanceof Error ? e.message : String(e) });
              }
              return lease.attachChild(pid, startedAt);
            },
          },
          signal,
        ),
    };
  };

  function start(lease: Lease, rawHandler: WorkerHandler): void {
    const handler = withNice(rawHandler);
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

    // Battery and metered networks (ADR-0009): no new leases; running work finishes, unless the battery is below 15%.
    const guard = deps.guard ?? composed.parts?.guard;
    const hold = guard === undefined ? { hold: null } as const : await guard.check().catch((e: unknown) => {
      log.warn('worker.guard-failed', { error: e instanceof Error ? e.message : String(e) });
      return { hold: null } as const;
    });
    if (hold.hold !== null && hold.cancelRunning) {
      for (const r of [...active.values()].filter((x) => x.handler.pausable !== false)) {
        await queue.cancel(r.lease.job.id, 'low battery');
        r.controller.abort();
      }
    }
    if (hold.hold !== held) {
      if (hold.hold === null) {
        log.info('worker.resource-hold-ended', { was: held });
        note({ kind: 'system', event: 'resumed', detail: 'Background work resumed: the machine is no longer on battery or a metered network' });
      } else {
        log.info('worker.resource-hold', { hold: hold.hold, detail: hold.detail });
        note({ kind: 'system', event: 'paused', detail: hold.detail });
      }
      held = hold.hold;
    }

    if (stopped || heartbeat.isDraining(instanceId)) return;
    const kinds = handlers.filter((h) => (!paused && held === null) || h.pausable === false).map((h) => h.kind);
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

export interface ServiceDeps {
  dataDir: string;
  /** The per-launch token; made here when not given. */
  token?: string;
  port: number;
  webRoot: string;
  now: () => number;
  logs: LoggerFactory;
  pid?: number;
  processes?: ProcessOps;
  /** The connected sources and registered engines About lists (ids only). */
  about?: { sources?: readonly { id: string }[]; engines?: readonly { id: string }[] };
  /** The running version, published in `run/service.json` for `prdash status`. */
  appVersion?: string;
  /**
   * What the service serves from the database (the sync status, Sync now, the live channel, the directory), built on the service's own connection
   * once the database is open: `bin/service.ts` passes `serviceCompose`. With no database yet (a first run before the launcher has
   * migrated one, a test) the service mounts none of it.
   */
  compose?: (ctx: { db: Db; ulid: () => Ulid; principal: Principal; dataDir: string; logs: LoggerFactory }) => Pick<AppOptions, 'sync' | 'live' | 'directory' | 'sources' | 'credentials' | 'queue' | 'history' | 'criteria'>;
}

export interface ServiceHandle {
  /** The URL with the launch token, as `prdash start` prints it. */
  url: string;
  stop(): Promise<void>;
}

export async function startService(deps: ServiceDeps): Promise<ServiceHandle> {
  const log = deps.logs.log('prdash:service:http');
  const token = deps.token ?? randomBytes(24).toString('base64url');
  // An older build never serves next to a newer database (ADR-0020): refuse before taking the lock or the port.
  assertNotNewer(checkDatabaseVersion({ dataDir: deps.dataDir, migrations: MIGRATIONS, appVersion: deps.appVersion ?? '' }));
  // One service per data dir: it owns the port and the token file (ADR-0009).
  mkdirSync(runDir(deps.dataDir), { recursive: true });
  const lock = acquireLock({ path: join(runDir(deps.dataDir), 'service.lock'), name: 'service', pid: deps.pid ?? process.pid, processes: deps.processes ?? realProcessOps, now: deps.now });
  // The launcher migrated the database before PM2 started this process; the service never migrates. Where there is none yet, the
  // service has nothing to read, so it mounts none of what comes from the database.
  let db: Db | undefined;
  let parts: ReturnType<NonNullable<ServiceDeps['compose']>> | undefined;
  try {
    if (deps.compose !== undefined && existsSync(join(deps.dataDir, 'review-queue.db'))) {
      ({ db } = await openStorage({ dataDir: deps.dataDir, migrations: MIGRATIONS, appVersion: deps.appVersion ?? '', now: deps.now, migrate: false, logs: deps.logs }));
      parts = deps.compose({ db, ulid: createUlids({ now: deps.now }), principal: { id: readPrincipalId(db), kind: 'local' }, dataDir: deps.dataDir, logs: deps.logs });
    }
  } catch (e) {
    db?.close();
    lock.release();
    throw e;
  }
  let app: Awaited<ReturnType<typeof buildApp>>;
  try {
    app = await buildApp({
      token,
      webRoot: deps.webRoot,
      launch: createLaunchVerifier({ token, now: deps.now }),
      about: { dataDir: deps.dataDir, ...deps.about, database: () => describeDatabase({ dataDir: deps.dataDir, migrations: MIGRATIONS, appVersion: deps.appVersion ?? '' }) },
      ...(parts?.sync === undefined ? {} : { sync: parts.sync }),
      ...(parts?.live === undefined ? {} : { live: parts.live }),
      ...(parts?.directory === undefined ? {} : { directory: parts.directory }),
      ...(parts?.sources === undefined ? {} : { sources: parts.sources }),
      ...(parts?.credentials === undefined ? {} : { credentials: parts.credentials }),
      ...(parts?.queue === undefined ? {} : { queue: parts.queue }),
      ...(parts?.history === undefined ? {} : { history: parts.history }),
      ...(parts?.criteria === undefined ? {} : { criteria: parts.criteria }),
    });
    await app.listen({ host: LOOPBACK_HOST, port: deps.port });
  } catch (e) {
    db?.close();
    lock.release();
    throw e;
  }
  const { port } = app.server.address() as AddressInfo;
  /** With the token: for a caller in this process (the dev server, tests). Nothing on disk or in a terminal carries it. */
  const url = `http://${LOOPBACK_HOST}:${port}/?${TOKEN_PARAM}=${token}`;

  // Where this service is, for `prdash start`, `status` and `open`: no token in it. The token is `run/token`, owner-only,
  // new at every start (ADR-0020); `prdash open` makes a one-time launch code from it.
  mkdirSync(runDir(deps.dataDir), { recursive: true });
  writeToken(deps.dataDir, token);
  const info = serviceInfoPath(deps.dataDir);
  writeFileSync(info, JSON.stringify({ pid: process.pid, port, url: `http://${LOOPBACK_HOST}:${port}/`, startedAt: deps.now(), ...(deps.appVersion === undefined ? {} : { version: deps.appVersion }) }), { mode: 0o600 });
  chmodSync(info, 0o600);
  log.info('service.listening', { port, pid: process.pid });

  return {
    url,
    async stop() {
      rmSync(info, { force: true });
      removeToken(deps.dataDir);
      await app.close();
      db?.close();
      lock.release();
      log.info('service.stopped', { port });
    },
  };
}
