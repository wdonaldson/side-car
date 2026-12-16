// Job queue port. Implementation: SQLite `job` table in storage. See ADR-0008, ADR-0009.
// Hosted seam: a Postgres (SKIP LOCKED) or remote-runner implementation of the same port.

import type { Principal, Ulid } from './storage.js';

export const JOB_QUEUE_CONTRACT_VERSION = '1.1.0';

export type JobState =
  | 'queued' | 'deferred' | 'waiting' | 'leased' | 'running' | 'cancel_requested'
  | 'succeeded' | 'failed' | 'cancelled' | 'superseded' | 'skipped';

export interface EnqueueOptions {
  dedupeKey?: string;              // joins an open job with the same key instead of adding one
  notBefore?: number;              // UTC ms; debounce and deferral
  priority?: number;               // lower runs first
  maxAttempts?: number;
}

export interface JobRecord<P = unknown> {
  id: Ulid; kind: string; payloadVersion: number; payload: P;
  principal: Principal; state: JobState; reason?: string;
  attempt: number; notBefore: number;
  correlation: { eventId?: string; actionId?: string; runId?: string };
}

/**
 * Work done in the same transaction as a job's state change (1.1.0): a settlement in the cost ledger, say. It runs
 * synchronously once the lease is known to still be held; if it throws, the state change is rolled back with it and
 * the error is rethrown. The two are atomic only when the stores share one database connection.
 */
export type SameTransaction = () => void;

export interface Lease<P = unknown> {
  job: JobRecord<P>;
  heartbeat(): Promise<void>;                         // extends the lease (every 15 s)
  complete(result?: unknown, also?: SameTransaction): Promise<void>;
  fail(reason: string, transient: boolean, also?: SameTransaction): Promise<void>;
  defer(reason: string, notBefore: number, also?: SameTransaction): Promise<void>;
  wait(reason: 'credential' | 'power' | 'network' | 'paused', retryAt: number, also?: SameTransaction): Promise<void>;
  skip(reason: string, also?: SameTransaction): Promise<void>;
  /** Records the engine process this job started, so a restart can find and stop it if it is orphaned (ADR-0009). */
  attachChild(pid: number, startedAt: number): Promise<void>;
}

/** What `admit` decides for a job the queue is about to lease (1.1.0). */
export type JobAdmission =
  | { run: true }
  | { run: false; action: 'defer'; reason: string; notBefore: number }
  | { run: false; action: 'skip'; reason: string };

export interface JobQueue {
  enqueue<P>(kind: string, payloadVersion: number, payload: P, who: Principal, opts?: EnqueueOptions): Promise<JobRecord<P>>;
  /**
   * Leases the next ready job of these kinds, or null. Atomic (BEGIN IMMEDIATE). `admit` runs in the same
   * transaction for each candidate (a cost reservation, say): a job it defers or skips is moved there, with the
   * reason, and the next candidate is tried; a job it admits is leased.
   */
  lease(kinds: readonly string[], owner: string, leaseMs: number, admit?: (job: JobRecord) => JobAdmission): Promise<Lease | null>;
  cancel(id: Ulid, reason: string): Promise<void>;
  supersede(dedupePrefix: string, reason: string): Promise<number>;
  /** On worker start: expired leases go back to queued once; a second interruption fails the job. */
  recoverExpired(owner: string): Promise<JobRecord[]>;
}

/** Handlers are idempotent and accept the current and the previous payloadVersion. */
export interface JobHandler<P = unknown> {
  kind: string;
  payloadVersions: readonly number[];
  handle(lease: Lease<P>, signal: AbortSignal): Promise<void>;
}
