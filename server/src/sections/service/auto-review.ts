import { join } from 'node:path';
import { createActivity } from '../activity/index.js';
import { BREAKER_STATE_KEY, DEFAULT_MAX_FAILURES, createBreaker, createKeyValueBreakerStore, type Breaker, type BreakerStatus } from '../agent-runner/index.js';
import { createSqliteActivityStore, createSqliteMeta, createUlids, openExistingDatabase, readMetaValue, readPrincipalId } from '../storage/index.js';

/**
 * Whether automatic review is stopped by the cost breaker (ADR-0015), and the one way to start it again. Both work from
 * the database file alone, so `prdash status` and `prdash resume` answer with the service and the worker down.
 */
const dbPath = (dataDir: string): string => join(dataDir, 'review-queue.db');

/** The breaker's state as the worker last wrote it. Reads nothing else, so it is cheap and cannot write. */
export function readAutoReview(dataDir: string): BreakerStatus {
  const raw = readMetaValue(dbPath(dataDir), BREAKER_STATE_KEY);
  const kv = { get: (): string | undefined => raw, set: (): void => undefined };
  return createBreaker({ store: createKeyValueBreakerStore(kv, BREAKER_STATE_KEY), now: () => 0, maxFailures: () => DEFAULT_MAX_FAILURES }).status();
}

export interface ResumeDeps { dataDir: string; now: () => number }

/** Closes the breaker and says so in Activity (`system: resumed`). Nothing to do, and nothing written, when it was not open. */
export async function resumeAutoReview(deps: ResumeDeps): Promise<ReturnType<Breaker['reset']>> {
  const db = openExistingDatabase(dbPath(deps.dataDir));
  if (db === undefined) return { wasOpen: false };
  try {
    const breaker = createBreaker({ store: createKeyValueBreakerStore(createSqliteMeta(db), BREAKER_STATE_KEY), now: deps.now, maxFailures: () => DEFAULT_MAX_FAILURES });
    const result = breaker.reset();
    if (result.wasOpen) {
      const activity = createActivity({
        store: createSqliteActivityStore(db),
        clock: { now: deps.now, localDay: (at: number = deps.now()) => new Date(at).toISOString().slice(0, 10) },
        ids: { ulid: createUlids({ now: deps.now }) },
      });
      await activity.recorder.record({ id: readPrincipalId(db), kind: 'local' }, { kind: 'system', event: 'resumed', detail: `Auto-review resumed (it had stopped: ${result.reason})` });
    }
    return result;
  } finally {
    db.close();
  }
}
