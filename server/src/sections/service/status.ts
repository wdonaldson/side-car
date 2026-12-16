import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readJobDepth, readWorkerHeartbeats } from '../storage/index.js';
import { serviceInfoPath } from './data-dir.js';
import { isPaused, pausePath } from './pause.js';
import { readAutoReview } from './auto-review.js';
import { realProcessOps, type ProcessOps } from './processes.js';
import type { BreakerStatus } from '../agent-runner/index.js';

/** The service shows "Background worker not running" when the heartbeat is older than this (ADR-0009: 3 times the 15 s beat). */
export const WORKER_STALE_MS = 45_000;

export interface Status {
  service: { running: boolean; pid?: number; port?: number; startedAt?: number; version?: string };
  worker: { running: boolean; pid?: number; version?: string; beatAgeMs?: number; draining?: boolean };
  paused: boolean;
  /** Automatic review, stopped or not, by the cost breaker (ADR-0015). */
  autoReview: BreakerStatus;
  /** Jobs by state. */
  queue: Record<string, number>;
}

export interface StatusDeps { dataDir: string; now: () => number; processes?: ProcessOps }

/** Reads files and SQLite only, so it works with the service and the worker down. Never includes the launch token. */
export function readStatus(deps: StatusDeps): Status {
  const processes = deps.processes ?? realProcessOps;
  const now = deps.now();

  let service: Status['service'] = { running: false };
  try {
    const info = JSON.parse(readFileSync(serviceInfoPath(deps.dataDir), 'utf8')) as { pid: number; port: number; startedAt: number; version?: string };
    if (processes.alive(info.pid)) service = { running: true, pid: info.pid, port: info.port, startedAt: info.startedAt, ...(info.version === undefined ? {} : { version: info.version }) };
  } catch {
    /* no service file: stopped */
  }

  const dbPath = join(deps.dataDir, 'review-queue.db');
  const beat = readWorkerHeartbeats(dbPath).at(-1);
  let worker: Status['worker'] = { running: false };
  if (beat) {
    const age = now - beat.beatAt;
    worker = { running: age <= WORKER_STALE_MS && processes.alive(beat.pid), pid: beat.pid, version: beat.appVersion, beatAgeMs: age, draining: beat.draining };
  }
  return { service, worker, paused: isPaused(deps.dataDir), autoReview: readAutoReview(deps.dataDir), queue: readJobDepth(dbPath) };
}

const seconds = (ms: number): string => `${Math.round(ms / 1000)} s`;

export function formatStatus(s: Status): string {
  const lines: string[] = [];
  lines.push(s.service.running ? `service  running (pid ${s.service.pid}, port ${s.service.port}${s.service.version === undefined ? '' : `, version ${s.service.version}`})` : 'service  stopped. Run `prdash start`.');
  if (s.worker.running) lines.push(`worker   running (pid ${s.worker.pid}, version ${s.worker.version}, heartbeat ${seconds(s.worker.beatAgeMs ?? 0)} ago)${s.worker.draining ? ', draining for an upgrade' : ''}`);
  else if (s.worker.pid !== undefined) lines.push(`worker   not running: the last heartbeat was ${seconds(s.worker.beatAgeMs ?? 0)} ago (pid ${s.worker.pid}). Run \`prdash start\`.`);
  else lines.push('worker   stopped. Run `prdash start`.');
  lines.push(s.paused ? `paused   yes: background work is stopped (${pausePath('<data dir>')}). Run \`prdash resume\` to continue.` : 'paused   no');
  lines.push(s.autoReview.open ? `reviews  automatic reviews stopped: ${s.autoReview.reason}. Run \`prdash resume\` to continue.` : 'reviews  automatic reviews on');
  const depth = Object.entries(s.queue).map(([state, n]) => `${state} ${n}`).join(', ');
  lines.push(`queue    ${depth === '' ? 'empty' : depth}`);
  return lines.join('\n');
}
