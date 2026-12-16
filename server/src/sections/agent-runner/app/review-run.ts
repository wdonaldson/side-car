import { createHash } from 'node:crypto';
import type { AbsPath, CostEstimate, JobAdmission, JobHandler, JobRecord, Lease, ReviewEngine, RunLimits, RunOutcome, ScopeRef, Trigger } from '@prdash/contracts';
import type { Registry } from '@prdash/core';
import type { Breaker, RunResult, Trip } from '../domain/breaker.js';
import type { CostLedger, RunRequest, ScopePath } from '../domain/cost.js';

/**
 * The `review.run` job (ADR-0003, ADR-0015): reserve its cost when the job is leased, run the engine, and settle the
 * cost in the same transaction as the job's own state change. So a worker that dies at any point leaves either a
 * reservation (found and reused when the job is recovered) or a settled, finished job; never a charge twice, never a
 * finished job with no charge.
 *
 * The breaker (ADR-0015) is consulted at admission and fed at settlement: an unattended run is held while it is open, and
 * every finished run is counted in the same transaction that settles it. The caps come from settings, read ahead of the
 * lease (`prepare`) because admission is synchronous.
 *
 * Not here yet (issue #179, and the sandbox work): the worktree and context folder, findings storage, the prompt
 * builder. The run is diff-only against the engine contract, and its result is not yet stored.
 */

export const REVIEW_RUN_KIND = 'review.run';
export const REVIEW_RUN_PAYLOAD_VERSION = 1;

export interface ReviewRunPayload {
  source: string;
  project?: string;
  /** `org/repo` for GitHub, `org/project/repo` for Azure DevOps. */
  repo: string;
  number: number;
  trigger: Trigger;
  engineId: string;
  model: string;
  /** The estimate the job was queued with (its P90 is what is reserved). Computed at enqueue from the run history. */
  estimate: CostEstimate;
}

/** The handler plus the admission and gate hooks the worker looks for. Structurally a `WorkerHandler` of the service section. */
export interface ReviewRunHandler extends JobHandler<ReviewRunPayload> {
  admit(job: JobRecord): JobAdmission;
  gate(job: JobRecord): ScopeRef | null;
  prepare(jobs: readonly JobRecord[]): Promise<void>;
  pausable: true;
}

export interface ReviewRunDeps {
  engines: Registry<ReviewEngine>;
  ledger: CostLedger;
  now: () => number;
  limits?: RunLimits;
  /** Where the engine's diff-only context would be. The mock engine reads nothing from it. */
  contextDir?: string;
  /** Holds unattended runs while it is open, and counts each finished run. Without one, nothing stops auto-review. */
  breaker?: Breaker;
  /** Called after a run that opened the breaker has been recorded (outside the transaction): the place to write the Activity entry. */
  onBreakerTrip?: (trip: Trip) => void;
  /** Reads the caps for the scopes about to be admitted, ahead of the lease. Without one, the ledger's own policy is used as it is. */
  readiness?: { prepare(scopes: readonly ScopePath[]): Promise<void>; ready(scope: ScopePath): boolean };
}

const DEFAULT_LIMITS: RunLimits = { maxTurns: 50, maxMicros: null, wallMs: 10 * 60_000, silenceMs: 2 * 60_000 };
const PLAN_LIMIT_UNKNOWN_MS = 5 * 3_600_000;
const RETRY_BREAKER_MS = 5 * 60_000;
const RETRY_READINESS_MS = 1_000;

/**
 * The run id for a job's next run: the job id for the first run, then `<id>.2`, `<id>.3`. The first one that is not
 * closed: an open reservation (a worker died holding it) is reused, a settled run is followed by a fresh one.
 */
export function runIdFor(ledger: Pick<CostLedger, 'status'>, jobId: string): string {
  for (let n = 1; ; n++) {
    const id = n === 1 ? jobId : `${jobId}.${n}`;
    const status = ledger.status(id);
    if (status === 'unknown' || status === 'open') return id;
  }
}

const scopeOf = (p: ReviewRunPayload): ScopePath => ({ source: p.source, ...(p.project === undefined ? {} : { project: p.project }), repo: p.repo });

const requestFor = (job: JobRecord, runId: string): RunRequest => {
  const p = job.payload as ReviewRunPayload;
  return {
    runId,
    prKey: `${p.repo}#${p.number}`,
    scope: scopeOf(p),
    estimate: p.estimate,
    trigger: p.trigger,
  };
};

export function createReviewRunHandler(deps: ReviewRunDeps): ReviewRunHandler {
  const { ledger } = deps;
  const limits = deps.limits ?? DEFAULT_LIMITS;

  return {
    kind: REVIEW_RUN_KIND,
    payloadVersions: [REVIEW_RUN_PAYLOAD_VERSION],
    pausable: true,

    /**
     * Unattended runs respect active hours at the narrowest scope they belong to, the repo; a click (`manual`) never goes
     * through the gate. The key is the repo's natural key (`gh:github.com/acme/api`), the one the settings scope tree reads.
     */
    gate(job) {
      const p = job.payload as ReviewRunPayload;
      return p.trigger === 'manual' ? null : { level: 'repo', key: `${p.source}/${p.repo}` };
    },

    prepare: (jobs) => deps.readiness?.prepare(jobs.map((j) => scopeOf(j.payload as ReviewRunPayload))) ?? Promise.resolve(),

    /** Runs inside the lease transaction: reserve the P90, or say why the run is held back. */
    admit(job): JobAdmission {
      const p = job.payload as ReviewRunPayload;
      const runId = runIdFor(ledger, job.id);
      if (ledger.status(runId) === 'open') return { run: true }; // a worker died holding the reservation: reuse it
      // A click is never held by the breaker; a run the user did not ask for waits while it is open.
      const breaker = p.trigger === 'manual' ? undefined : deps.breaker?.status();
      if (breaker?.open) return { run: false, action: 'defer', reason: `Auto-review is stopped: ${breaker.reason}. Run \`prdash resume\` to continue.`, notBefore: deps.now() + RETRY_BREAKER_MS };
      if (deps.readiness && !deps.readiness.ready(scopeOf(p))) return { run: false, action: 'defer', reason: 'reading limits', notBefore: deps.now() + RETRY_READINESS_MS };
      const adm = ledger.reserve(requestFor(job, runId));
      if (adm.kind === 'reserve') return { run: true };
      if (adm.kind === 'defer') return { run: false, action: 'defer', reason: adm.reason.message, notBefore: adm.notBefore ?? deps.now() + 5 * 60_000 };
      return { run: false, action: 'skip', reason: adm.reason.message };
    },

    async handle(lease: Lease<ReviewRunPayload>, signal: AbortSignal): Promise<void> {
      const p = lease.job.payload;
      const runId = runIdFor(ledger, lease.job.id);
      const engine = deps.engines.get(p.engineId);
      if (!engine) {
        await lease.fail(`engine "${p.engineId}" is not installed`, false, () => ledger.release(runId));
        return;
      }
      const prompt = `Pull request: ${p.repo}#${p.number}\n`;
      const input = {
        jobId: lease.job.id,
        worktree: null,
        contextDir: (deps.contextDir ?? '/') as AbsPath,
        model: p.model,
        prompt: { text: prompt, hash: createHash('sha256').update(prompt).digest('hex') },
        findingsSchema: {},
        env: {},
      };

      const outcome = await engine.run(input, limits, () => undefined, signal);
      let trip: Trip | undefined;
      const settle = (): void => {
        ledger.finish(runId, outcome);
        const result = resultOf(runId, outcome, p.estimate.p90Micros);
        if (result && deps.breaker) trip = deps.breaker.record(result);
      };

      if (signal.aborted) {
        // A cancel (pause, supersede) is in the queue: charge what the run used and record it. A shutdown is not: leave
        // the reservation open and the lease held, and the next start resumes the run without charging twice.
        await lease.heartbeat().catch(async (e: unknown) => {
          if (e instanceof Error && e.name === 'CancelRequestedError') await lease.fail('cancelled', false, () => ledger.finish(runId, outcome));
          else throw e;
        });
        return;
      }
      await finish(lease, outcome, settle, deps.now);
      if (trip) deps.onBreakerTrip?.(trip); // only when the settling transaction held: a lost lease throws before here
    },
  };
}

/** What the breaker counts: a finished run is `ok` or `failed`; a plan-limit wait is neither, and a cancel never gets here. */
function resultOf(runId: string, outcome: RunOutcome, p90Micros: number | null): RunResult | undefined {
  if (outcome.kind === 'plan-limit') return undefined;
  const costMicros = outcome.usage?.costMicros ?? null;
  return { runId, outcome: outcome.kind === 'ok' ? 'ok' : 'failed', costMicros, p90Micros };
}

async function finish(lease: Lease, outcome: RunOutcome, settle: () => void, now: () => number): Promise<void> {
  switch (outcome.kind) {
    case 'ok':
      return lease.complete({ findings: Array.isArray(outcome.findings) ? outcome.findings.length : 0 }, settle);
    case 'invalid-output':
      return lease.fail('the engine did not return a findings document', false, settle);
    case 'limit':
      return lease.fail(`the run hit its ${outcome.which} limit`, false, settle);
    case 'plan-limit':
      return lease.defer('Your plan usage limit was reached; unattended reviews wait for it to reset', outcome.resetsAt ?? now() + PLAN_LIMIT_UNKNOWN_MS, settle);
    case 'error':
      return lease.fail(outcome.message, outcome.transient, settle);
  }
}
