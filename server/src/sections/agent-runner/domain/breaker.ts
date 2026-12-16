// The cost breaker (ADR-0015, issue #179): auto-review stops when a run costs more than 3 times its P90, or after N
// runs fail in a row, and stays stopped until the user says so (`prdash resume`). A click (a manual run) is never held by
// it. Pure: the state sits behind a small synchronous store, so it can be written inside the job's own transaction.
//
// Not here yet (ADR-0015 lists them): hourly spend over half the daily cap, a failed canary, a billing-source change.

/** Where the breaker's state is kept in the `meta` table. */
export const BREAKER_STATE_KEY = 'agent-runner.breaker';
export const SPIKE_FACTOR = 3;
export const DEFAULT_MAX_FAILURES = 3;

export type TripKind = 'cost-spike' | 'failures';

export interface BreakerState {
  trippedAt: number | null;
  reason: string | null;
  kind: TripKind | null;
  consecutiveFailures: number;
}

export interface BreakerStore {
  read(): BreakerState;
  write(state: BreakerState): void;
}

/** What a finished run tells the breaker. `ok` and `failed` only: a plan-limit wait or a cancel is neither, and is not recorded. */
export interface RunResult {
  runId: string;
  outcome: 'ok' | 'failed';
  /** What it cost, in micro-USD; null when there was no dollar figure. */
  costMicros: number | null;
  /** The P90 the run was admitted on; null or 0 means there was no dollar basis. */
  p90Micros: number | null;
}

export interface Trip {
  kind: TripKind;
  reason: string;
  at: number;
}

export type BreakerStatus = { open: false } | { open: true; since: number; reason: string };

export interface Breaker {
  status(): BreakerStatus;
  /** Counts a finished run. Returns the trip when this run opened the breaker, and nothing otherwise. */
  record(run: RunResult): Trip | undefined;
  /** Closes the breaker and clears the failure count. */
  reset(): { wasOpen: false } | { wasOpen: true; reason: string };
}

export interface BreakerDeps {
  store: BreakerStore;
  now: () => number;
  /** N, read at each run so a changed setting applies to the next one. */
  maxFailures: () => number;
}

const CLOSED: BreakerState = { trippedAt: null, reason: null, kind: null, consecutiveFailures: 0 };
const usd = (micros: number): string => `$${(micros / 1_000_000).toFixed(2)}`;

export function createBreaker(deps: BreakerDeps): Breaker {
  const { store } = deps;
  return {
    status() {
      const s = store.read();
      return s.trippedAt === null ? { open: false } : { open: true, since: s.trippedAt, reason: s.reason ?? 'the breaker tripped' };
    },

    record(run) {
      const s = store.read();
      const failures = run.outcome === 'ok' ? 0 : s.consecutiveFailures + 1;
      let trip: Trip | undefined;
      if (s.trippedAt === null) {
        const spike = run.costMicros !== null && run.p90Micros !== null && run.p90Micros > 0 && run.costMicros > SPIKE_FACTOR * run.p90Micros;
        if (spike) {
          trip = { kind: 'cost-spike', at: deps.now(), reason: `run ${run.runId} cost ${usd(run.costMicros as number)}, more than ${SPIKE_FACTOR} times its ${usd(run.p90Micros as number)} estimate` };
        } else if (failures >= deps.maxFailures()) {
          trip = { kind: 'failures', at: deps.now(), reason: `${failures} ${failures === 1 ? 'run' : 'runs'} failed in a row` };
        }
      }
      if (trip) store.write({ trippedAt: trip.at, reason: trip.reason, kind: trip.kind, consecutiveFailures: failures });
      else if (failures !== s.consecutiveFailures) store.write({ ...s, consecutiveFailures: failures });
      return trip;
    },

    reset() {
      const s = store.read();
      store.write({ ...CLOSED });
      return s.trippedAt === null ? { wasOpen: false } : { wasOpen: true, reason: s.reason ?? 'the breaker tripped' };
    },
  };
}

export function createMemoryBreakerStore(): BreakerStore {
  let state: BreakerState = { ...CLOSED };
  return { read: () => ({ ...state }), write: (s) => void (state = { ...s }) };
}

/** A synchronous text key-value store; storage's `createSqliteMeta` is one. */
export interface SyncKeyValue {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
}

/** The breaker's state as one JSON value under `key`. Anything unreadable is a closed breaker with no failures. */
export function createKeyValueBreakerStore(kv: SyncKeyValue, key: string): BreakerStore {
  return {
    read() {
      const raw = kv.get(key);
      if (raw === undefined) return { ...CLOSED };
      try {
        const s = JSON.parse(raw) as Partial<BreakerState>;
        const tripped = typeof s.trippedAt === 'number';
        return {
          trippedAt: tripped ? (s.trippedAt as number) : null,
          reason: tripped && typeof s.reason === 'string' ? s.reason : null,
          kind: tripped && (s.kind === 'cost-spike' || s.kind === 'failures') ? s.kind : null,
          consecutiveFailures: typeof s.consecutiveFailures === 'number' && s.consecutiveFailures >= 0 ? s.consecutiveFailures : 0,
        };
      } catch {
        return { ...CLOSED };
      }
    },
    write: (s) => kv.set(key, JSON.stringify(s)),
  };
}
