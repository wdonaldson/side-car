import type { JobState, Ulid } from '@prdash/contracts';

/**
 * The persistence port of the job queue (ADR-0008). The SQLite `job` table implements it in `storage`; an in-memory
 * store backs tests. Transactions are synchronous (no `await` inside): `immediate` is `BEGIN IMMEDIATE`, which is
 * what makes leasing atomic across the service and worker connections.
 */
export const OPEN_STATES: readonly JobState[] = ['queued', 'deferred', 'waiting', 'leased', 'running', 'cancel_requested'];
export const READY_STATES: readonly JobState[] = ['queued', 'deferred', 'waiting'];
export const HELD_STATES: readonly JobState[] = ['leased', 'running', 'cancel_requested'];

export interface JobRow {
  id: Ulid;
  kind: string;
  payloadVersion: number;
  /** JSON text. Ids and flags only, never PR text. */
  payload: string;
  dedupeKey: string | null;
  principalId: Ulid;
  state: JobState;
  reason: string | null;
  notBefore: number;
  priority: number;
  /** Failed tries and interruptions so far; the job is dead-lettered when it reaches `maxAttempts`. */
  attempt: number;
  /** Times a worker died holding the lease; the second one makes the job poison. */
  interruptions: number;
  maxAttempts: number;
  leaseOwner: string | null;
  leaseExpiresAt: number | null;
  childPid: number | null;
  childStartedAt: number | null;
  /** JSON text: `{ eventId, actionId, runId }`. */
  correlation: string;
  createdAt: number;
  updatedAt: number;
}

export type JobPatch = Partial<Omit<JobRow, 'id'>>;

export interface JobTx {
  insert(row: JobRow): void;
  get(id: Ulid): JobRow | undefined;
  update(id: Ulid, patch: JobPatch): void;
  /** The open job (any state but ended) holding this dedupe key. */
  findOpenByDedupe(key: string): JobRow | undefined;
  /** The next job to lease: state queued, deferred or waiting, `notBefore <= now`, one of `kinds`; lowest priority number, then `notBefore`, then `createdAt`, then id. */
  nextReady(kinds: readonly string[], now: number): JobRow | undefined;
  /** The next ready jobs in lease order (same rules as `nextReady`), up to `limit`, without leasing them. */
  readyList(kinds: readonly string[], now: number, limit: number): JobRow[];
  /** Held jobs whose lease ran out (`leaseExpiresAt <= now`). */
  expiredLeases(now: number): JobRow[];
  /** Every held job (leased, running or cancel_requested), expired or not. */
  held(): JobRow[];
  /** Open jobs whose dedupe key starts with `prefix` (plain text: no wildcards). */
  openByDedupePrefix(prefix: string): JobRow[];
  list(filter: { state?: JobState; kind?: string }): JobRow[];
}

export interface JobStore {
  /** One write transaction, `BEGIN IMMEDIATE`; if `fn` throws, nothing it changed is kept. */
  immediate<T>(fn: (tx: JobTx) => T): T;
  /** Reads only. */
  read<T>(fn: (tx: JobTx) => T): T;
}
