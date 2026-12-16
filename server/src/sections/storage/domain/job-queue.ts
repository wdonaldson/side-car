import type { EnqueueOptions, JobHandler, JobQueue, JobRecord, JobState, Lease, Principal, SameTransaction, Ulid } from '@prdash/contracts';
import { currentCorrelation } from '@prdash/core';
import { HELD_STATES, OPEN_STATES, READY_STATES, type JobRow, type JobStore, type JobTx } from './job-store.js';

/**
 * The job queue (ADR-0008, ADR-0009) over a `JobStore`: dedupe key, `not_before`, lease with expiry and heartbeat,
 * attempts with backoff, payload versions and a dead letter. Every state change is one `BEGIN IMMEDIATE`
 * transaction, so the service and the worker (two connections to one file) never both win a job. Handlers are
 * idempotent; a worker whose lease was taken away (it stalled, the lease expired and was recovered) can no longer
 * settle the job, which is what makes recovery exactly-once.
 */

export const DEFAULT_PRIORITY = 100;
export const DEFAULT_MAX_ATTEMPTS = 3;
const BACKOFF_BASE_MS = 5_000;
const BACKOFF_CAP_MS = 15 * 60_000;

/** Exponential backoff: 5 s after the first failed try, doubling, capped at 15 minutes. */
export const defaultBackoff = (attempt: number): number => Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempt - 1));

/** The lease is no longer this worker's (it expired and was recovered, or the job ended). Stop; do not settle. */
export class LeaseLostError extends Error {
  constructor(readonly jobId: Ulid) {
    super(`Job ${jobId} is no longer leased to this worker.`);
    this.name = 'LeaseLostError';
  }
}

/** Raised by `heartbeat()` once a cancel (or supersede) was requested for the running job: wind down and stop. */
export class CancelRequestedError extends Error {
  constructor(readonly jobId: Ulid, readonly reason: string) {
    super(`Job ${jobId} was asked to stop: ${reason}`);
    this.name = 'CancelRequestedError';
  }
}

/** Thrown by a handler that cannot go on for now but should not fail: the job waits (ADR-0009). */
export class JobWaitError extends Error {
  constructor(readonly reason: 'credential' | 'power' | 'network' | 'paused', message: string, readonly retryAfterMs: number = 60_000) {
    super(message);
    this.name = 'JobWaitError';
  }
}

export interface ChildProcessRecord { jobId: Ulid; pid: number; startedAt: number }

export interface JobQueueAdmin extends JobQueue {
  get(id: Ulid): Promise<JobRecord | undefined>;
  list(filter: { state?: JobState; kind?: string }): Promise<JobRecord[]>;
  /**
   * Recovers every held lease, expired or not, exactly like `recoverExpired`. Call it only after taking the
   * single-instance lock (ADR-0009): then no other worker is alive, so a lease that has not yet expired belongs to
   * a worker that died, and waiting out its 60 s would only delay the job.
   */
  recoverHeld(): Promise<JobRecord[]>;
  /** The engine processes held jobs started (`Lease.attachChild`): read before recovery, which clears them. */
  listChildren(): Promise<ChildProcessRecord[]>;
  /** A credential (or power, or network) is back: jobs waiting on it are due now. Returns how many. */
  wakeWaiting(reason: 'credential' | 'power' | 'network' | 'paused'): Promise<number>;
  /** The jobs that would be leased next, in order, without leasing them: lets the worker ask the active-hours gate first. */
  peekReady(kinds: readonly string[], limit: number): Promise<JobRecord[]>;
  /** Jobs per state, for `prdash status`. */
  depth(): Promise<Partial<Record<JobState, number>>>;
}

export interface JobQueueDeps {
  store: JobStore;
  now: () => number;
  ulid: () => Ulid;
  /** Milliseconds to wait before retry number `attempt` (1 = after the first failed try). */
  backoff?: (attempt: number) => number;
}

const record = (r: JobRow): JobRecord => ({
  id: r.id,
  kind: r.kind,
  payloadVersion: r.payloadVersion,
  payload: JSON.parse(r.payload) as unknown,
  principal: { id: r.principalId, kind: 'local' },
  state: r.state,
  ...(r.reason === null ? {} : { reason: r.reason }),
  attempt: r.attempt,
  notBefore: r.notBefore,
  correlation: JSON.parse(r.correlation) as JobRecord['correlation'],
});

const ENDED: readonly JobState[] = ['succeeded', 'failed', 'cancelled', 'superseded', 'skipped'];
const FREE = { leaseOwner: null, leaseExpiresAt: null, childPid: null, childStartedAt: null } as const;

/** Runs a synchronous store call and returns its result, or its error, as a promise (ports are async for callers). */
const asPromise = <T>(fn: () => T): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    try {
      resolve(fn());
    } catch (e) {
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  });

export function createJobQueue(deps: JobQueueDeps): JobQueueAdmin {
  const { store, now, ulid } = deps;
  const backoff = deps.backoff ?? defaultBackoff;

  /** The job this lease still holds, or a LeaseLostError. */
  const held = (tx: JobTx, id: Ulid, token: string): JobRow => {
    const row = tx.get(id);
    if (!row || row.leaseOwner !== token || !HELD_STATES.includes(row.state)) throw new LeaseLostError(id);
    return row;
  };

  function makeLease(job: JobRow, token: string, leaseMs: number): Lease {
    const id = job.id;
    /** Ends the lease with `settle`, or with the cancel the job was asked for if one is pending. */
    const finish = (settle: (row: JobRow) => Partial<JobRow>, keepCancel: boolean, also?: SameTransaction): Promise<void> =>
      asPromise(() =>
        store.immediate((tx) => {
          const row = held(tx, id, token);
          also?.();
          if (row.state === 'cancel_requested' && keepCancel) {
            tx.update(id, { state: 'cancelled', ...FREE, updatedAt: now() });
          } else tx.update(id, { ...settle(row), ...FREE, updatedAt: now() });
        }),
      );
    return {
      job: record({ ...job, state: 'running' }),
      heartbeat: () =>
        asPromise(() =>
          store.immediate((tx) => {
            const row = held(tx, id, token);
            tx.update(id, { leaseExpiresAt: now() + leaseMs, updatedAt: now() });
            if (row.state === 'cancel_requested') throw new CancelRequestedError(id, row.reason ?? 'cancelled');
          }),
        ),
      complete: (_result, also) => finish(() => ({ state: 'succeeded', reason: null }), false, also),
      fail: (reason, transient, also) =>
        finish(
          (row) => {
            if (!transient) return { state: 'failed', reason };
            const attempt = row.attempt + 1;
            if (attempt >= row.maxAttempts) return { state: 'failed', attempt, reason: `${reason} (gave up after ${attempt} attempts)` };
            return { state: 'queued', attempt, reason, notBefore: now() + backoff(attempt) };
          },
          true,
          also,
        ),
      defer: (reason, notBefore, also) => finish(() => ({ state: 'deferred', reason, notBefore }), true, also),
      wait: (reason, retryAt, also) => finish(() => ({ state: 'waiting', reason, notBefore: retryAt }), true, also),
      skip: (reason, also) => finish(() => ({ state: 'skipped', reason }), true, also),
      attachChild: (pid, startedAt) =>
        asPromise(() =>
          store.immediate((tx) => {
            held(tx, id, token);
            tx.update(id, { childPid: pid, childStartedAt: startedAt, updatedAt: now() });
          }),
        ),
    };
  }

  /** Held jobs back to the queue once; a second interruption fails the job as poison; a cancel in flight ends as cancelled. */
  const recover = (tx: JobTx, rows: JobRow[]): JobRecord[] => {
    const out: JobRecord[] = [];
    for (const row of rows) {
      const t = now();
      let patch: Partial<JobRow>;
      if (row.state === 'cancel_requested') patch = { state: 'cancelled', ...FREE, updatedAt: t };
      else if (row.interruptions >= 1) {
        patch = { state: 'failed', reason: 'poison: interrupted twice while running', attempt: row.attempt + 1, interruptions: row.interruptions + 1, ...FREE, updatedAt: t };
      } else patch = { state: 'queued', attempt: row.attempt + 1, interruptions: 1, reason: 'lease expired; requeued once', notBefore: t, ...FREE, updatedAt: t };
      tx.update(row.id, patch);
      out.push(record({ ...row, ...patch }));
    }
    return out;
  };

  const stop = (tx: JobTx, row: JobRow, reason: string, final: 'cancelled' | 'superseded'): boolean => {
    if (ENDED.includes(row.state) || row.state === 'cancel_requested') return false;
    if (READY_STATES.includes(row.state)) tx.update(row.id, { state: final, reason, ...FREE, updatedAt: now() });
    else tx.update(row.id, { state: 'cancel_requested', reason, updatedAt: now() });
    return true;
  };

  return {
    enqueue: <P>(kind: string, payloadVersion: number, payload: P, who: Principal, opts: EnqueueOptions = {}): Promise<JobRecord<P>> =>
      asPromise(() =>
        store.immediate((tx) => {
          if (opts.dedupeKey !== undefined) {
            const open = tx.findOpenByDedupe(opts.dedupeKey);
            if (open) return record(open) as JobRecord<P>;
          }
          const c = currentCorrelation();
          const correlation = Object.fromEntries(([['eventId', c.eventId], ['actionId', c.actionId], ['runId', c.runId]] as const).filter(([, v]) => v !== undefined));
          const t = now();
          const row: JobRow = {
            id: ulid(), kind, payloadVersion, payload: JSON.stringify(payload ?? null), dedupeKey: opts.dedupeKey ?? null, principalId: who.id,
            state: 'queued', reason: null, notBefore: opts.notBefore ?? t, priority: opts.priority ?? DEFAULT_PRIORITY, attempt: 0, interruptions: 0,
            maxAttempts: opts.maxAttempts ?? DEFAULT_MAX_ATTEMPTS, leaseOwner: null, leaseExpiresAt: null, childPid: null, childStartedAt: null,
            correlation: JSON.stringify(correlation), createdAt: t, updatedAt: t,
          };
          tx.insert(row);
          return record(row) as JobRecord<P>;
        }),
      ),

    lease: (kinds, owner, leaseMs, admit) =>
      asPromise(() =>
        store.immediate((tx) => {
          for (;;) {
            const next = tx.nextReady(kinds, now());
            if (!next) return null;
            if (admit) {
              const verdict = admit(record(next));
              if (!verdict.run) {
                // Held back for a reason the UI can show; it leaves the ready set, so the next candidate is tried.
                if (verdict.action === 'defer') tx.update(next.id, { state: 'deferred', reason: verdict.reason, notBefore: verdict.notBefore, updatedAt: now() });
                else tx.update(next.id, { state: 'skipped', reason: verdict.reason, updatedAt: now() });
                continue;
              }
            }
            // One token per lease, so an old lease object cannot settle a job that was recovered and leased again.
            const token = `${owner}#${ulid()}`;
            const patch = { state: 'running' as const, leaseOwner: token, leaseExpiresAt: now() + leaseMs, updatedAt: now() };
            tx.update(next.id, patch);
            return makeLease({ ...next, ...patch }, token, leaseMs);
          }
        }),
      ),

    cancel: (id, reason) =>
      asPromise(() =>
        store.immediate((tx) => {
          const row = tx.get(id);
          if (!row) throw new Error(`Unknown job ${id}.`);
          stop(tx, row, reason, 'cancelled');
        }),
      ),

    supersede: (prefix, reason) =>
      asPromise(() => store.immediate((tx) => tx.openByDedupePrefix(prefix).filter((row) => stop(tx, row, reason, 'superseded')).length)),

    recoverExpired: () => asPromise(() => store.immediate((tx) => recover(tx, tx.expiredLeases(now())))),
    recoverHeld: () => asPromise(() => store.immediate((tx) => recover(tx, tx.held()))),

    listChildren: () =>
      asPromise(() =>
        store.read((tx) => tx.held().flatMap((r) => (r.childPid === null ? [] : [{ jobId: r.id, pid: r.childPid, startedAt: r.childStartedAt ?? 0 }]))),
      ),

    wakeWaiting: (reason) =>
      asPromise(() =>
        store.immediate((tx) => {
          const due = tx.list({ state: 'waiting' }).filter((r) => r.reason === reason);
          for (const r of due) tx.update(r.id, { notBefore: now(), updatedAt: now() });
          return due.length;
        }),
      ),

    peekReady: (kinds, limit) => asPromise(() => store.read((tx) => tx.readyList(kinds, now(), limit).map(record))),

    depth: () =>
      asPromise(() =>
        store.read((tx) => {
          const counts: Partial<Record<JobState, number>> = {};
          for (const r of tx.list({})) counts[r.state] = (counts[r.state] ?? 0) + 1;
          return counts;
        }),
      ),

    get: (id) => asPromise(() => store.read((tx) => {
      const row = tx.get(id);
      return row && record(row);
    })),
    list: (filter) => asPromise(() => store.read((tx) => tx.list(filter).map(record))),
  };
}

const settleMethods = ['complete', 'fail', 'defer', 'wait', 'skip'] as const;

/**
 * Runs a leased job through its handler. A job whose payload version the handler does not accept is failed, not run:
 * older ones with "re-queue after upgrade", newer ones as coming from a newer build. A handler that returns without
 * settling the lease completes it; one that throws fails it as transient (retried with backoff); one that stops
 * because a heartbeat said so, or because the lease was lost, is left as the queue has it.
 */
export interface DispatchOptions {
  now?: () => number;
  /** Called when a job goes on hold; `first` is false for a retry that is still waiting for the same reason (record Activity once, not per retry). */
  onWaiting?: (job: JobRecord, reason: JobWaitError['reason'], first: boolean) => void;
}

export async function dispatchLease(lease: Lease, handler: JobHandler, signal: AbortSignal, options: DispatchOptions = {}): Promise<void> {
  const { payloadVersion } = lease.job;
  const oldest = Math.min(...handler.payloadVersions);
  const newest = Math.max(...handler.payloadVersions);
  if (payloadVersion < oldest) {
    await lease.fail(`payload version ${payloadVersion} is older than this build supports (${oldest}); re-queue after upgrade`, false);
    return;
  }
  if (payloadVersion > newest) {
    await lease.fail(`payload version ${payloadVersion} is newer than this build understands (up to ${newest}); it was written by a newer version`, false);
    return;
  }

  let settled = false;
  const watched: Lease = { ...lease };
  for (const m of settleMethods) {
    const original = lease[m] as (...a: unknown[]) => Promise<void>;
    (watched as unknown as Record<string, unknown>)[m] = async (...a: unknown[]) => {
      await original(...a);
      settled = true;
    };
  }
  try {
    await handler.handle(watched, signal);
    if (!settled && signal.aborted) {
      // Stopped on request. A cancel or pause is in the queue: record it. A shutdown is not: leave the lease held and let
      // the next start recover the job (once).
      await lease.heartbeat();
      return;
    }
    if (!settled) await lease.complete();
  } catch (e) {
    if (e instanceof LeaseLostError) return;
    if (e instanceof JobWaitError && !settled) {
      options.onWaiting?.(lease.job, e.reason, lease.job.reason !== e.reason);
      await lease.wait(e.reason, (options.now ?? Date.now)() + e.retryAfterMs).catch((x: unknown) => { if (!(x instanceof LeaseLostError)) throw x; });
      return;
    }
    if (e instanceof CancelRequestedError) {
      if (!settled) await lease.fail(e.reason, false).catch((x: unknown) => { if (!(x instanceof LeaseLostError)) throw x; });
      return;
    }
    if (settled) throw e;
    await lease.fail(e instanceof Error ? e.message : String(e), true).catch((x: unknown) => { if (!(x instanceof LeaseLostError)) throw x; });
  }
}

export { OPEN_STATES };
