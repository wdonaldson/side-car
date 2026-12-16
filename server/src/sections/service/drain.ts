import { join } from 'node:path';
import { cancelDrain, readJobDepth, readWorkerHeartbeats, requestDrain } from '../storage/index.js';
import { realProcessOps, type ProcessOps } from './processes.js';
import { WORKER_STALE_MS } from './status.js';

/**
 * Drain before migrate (ADR-0009). An upgrade that changes the database first asks the running worker to stop taking new
 * work (`worker_heartbeat.draining`) and waits for what it is running to finish, so a migration never runs under a review
 * that is half-way. A worker that is not running (no heartbeat, a stale one, or a dead process) has nothing to wait for.
 */
export type DrainResult =
  | { kind: 'none' }
  | { kind: 'drained'; waitedMs: number }
  /** Reviews were still running at the limit. The drain request is withdrawn, so the worker carries on as before. */
  | { kind: 'timeout'; running: number; waitedMs: number };

export interface DrainDeps {
  dataDir: string;
  now: () => number;
  /** How long to wait for running jobs to finish. */
  timeoutMs: number;
  pollMs?: number;
  processes?: ProcessOps;
  /** Plain messages for the person at the terminal. */
  say: (message: string) => void;
  /** Replaced in tests. */
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_POLL_MS = 500;
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export async function drainBeforeMigrate(deps: DrainDeps): Promise<DrainResult> {
  const processes = deps.processes ?? realProcessOps;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const pollMs = deps.pollMs ?? DEFAULT_POLL_MS;
  const dbPath = join(deps.dataDir, 'review-queue.db');

  const workerRunning = (): boolean => {
    const beat = readWorkerHeartbeats(dbPath).at(-1);
    return beat !== undefined && deps.now() - beat.beatAt <= WORKER_STALE_MS && processes.alive(beat.pid);
  };
  const running = (): number => readJobDepth(dbPath)['running'] ?? 0;

  if (!workerRunning()) return { kind: 'none' };
  requestDrain(dbPath);
  deps.say('The database needs upgrading. Asking the background worker to finish its work and stop taking more...');

  const start = deps.now();
  let told = -1;
  for (;;) {
    const n = running();
    if (n === 0 || !workerRunning()) return { kind: 'drained', waitedMs: deps.now() - start };
    if (n !== told) {
      deps.say(`${plural(n, 'review is', 'reviews are')} still running; waiting for ${n === 1 ? 'it' : 'them'} to finish...`);
      told = n;
    }
    const waited = deps.now() - start;
    if (waited >= deps.timeoutMs) {
      cancelDrain(dbPath);
      return { kind: 'timeout', running: n, waitedMs: waited };
    }
    await sleep(Math.min(pollMs, deps.timeoutMs - waited));
  }
}
