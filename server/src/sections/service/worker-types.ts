import type { ActivityData, BackgroundGate, JobAdmission, JobHandler, JobRecord, Principal, ScopeRef, Ulid } from '@prdash/contracts';
import type { LoggerFactory } from '@prdash/core';
import type { Db, JobQueueAdmin } from '../storage/index.js';
import type { CleanupReport } from './cleanup.js';
import type { ProcessOps } from './processes.js';
import type { RecurringSpec } from './recurring.js';

/** The worker's types (ADR-0008): what a job handler is, what the composition gives the worker, what starts it and what it hands back. `process.ts` re-exports them. */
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
  /** The nice level for engine processes. */
  niceLevel?: () => number;
  /** Run at the start of every pass, for what the worker reads from settings and keeps (the nice level). A throw is logged and the pass goes on. */
  beforePass?: () => Promise<void>;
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
