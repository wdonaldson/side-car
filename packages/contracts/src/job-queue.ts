// Job queue port. Implementation: SQLite `job` table in storage. See ADR-0008, ADR-0009.
// Hosted seam: a Postgres (SKIP LOCKED) or remote-runner implementation of the same port.

import type { Principal, Ulid } from './storage.js';

export const JOB_QUEUE_CONTRACT_VERSION = '1.0.0';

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

export interface Lease<P = unknown> {
  job: JobRecord<P>;
  heartbeat(): Promise<void>;                         // extends the lease (every 15 s)
  complete(result?: unknown): Promise<void>;
  fail(reason: string, transient: boolean): Promise<void>;
  defer(reason: string, notBefore: number): Promise<void>;
  wait(reason: 'credential' | 'power' | 'network' | 'paused', retryAt: number): Promise<void>;
  skip(reason: string): Promise<void>;
}

export interface JobQueue {
  enqueue<P>(kind: string, payloadVersion: number, payload: P, who: Principal, opts?: EnqueueOptions): Promise<JobRecord<P>>;
  /** Leases the next ready job of these kinds, or null. Atomic (BEGIN IMMEDIATE). */
  lease(kinds: readonly string[], owner: string, leaseMs: number): Promise<Lease | null>;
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
