import type { BackgroundGate, GateDecision, JobAdmission, JobRecord } from '@prdash/contracts';
import type { Logger } from '@prdash/core';
import type { JobQueueAdmin } from '../storage/index.js';
import type { WorkerHandler } from './worker-types.js';

const HOUR_MS = 3_600_000;

export interface GateAdmissionDeps {
  queue: JobQueueAdmin;
  byKind: (kind: string) => WorkerHandler | undefined;
  gate: () => BackgroundGate;
  now: () => number;
  log: Logger;
}

/** The worker's two checks before a job runs: the active-hours gate (asked ahead, async) and admission (inside the lease transaction). */
export function createGateAdmission(deps: GateAdmissionDeps): { askGate(kinds: readonly string[]): Promise<void>; admit(job: JobRecord): JobAdmission } {
  const { queue, byKind, gate, now, log } = deps;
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
  return { askGate, admit };
}
