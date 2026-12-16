import { join } from 'node:path';
import type { AbsPath, CostEstimate, ReviewEngine, ReviewInput } from '@prdash/contracts';
import type { Registry } from '@prdash/core';
import { createActivity } from '../activity/index.js';
import { REVIEW_RUN_KIND, REVIEW_RUN_PAYLOAD_VERSION, type ReviewRunPayload } from '../agent-runner/index.js';
import { MIGRATIONS, createJobQueue, createSqliteActivityStore, createSqliteJobStore, createUlids, openExistingDatabase, readPrincipalId } from '../storage/index.js';
import { isPaused } from './pause.js';
import { checkDatabaseVersion } from './version-guard.js';

/**
 * `prdash run <pr>` (ADR-0020): queue one manual review. The job is the same `review.run` the UI's Review button will queue,
 * with `trigger: 'manual'`, so the worker treats it as the person's own request: it does not wait for active hours and the
 * cost breaker does not hold it (agent-runner `gate` and `admit`). Pause all still wins, because pause stops every
 * background run (ADR-0009); the answer says so. Nothing is posted anywhere: the findings stay local until a click.
 */

export class ManualReviewError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ManualReviewError';
  }
}

export interface PrRef {
  /** `gh:github.com`, `gh:ghe.contoso.com`, `ado:dev.azure.com`: the source's natural key. */
  source: string;
  /** `org/repo` for GitHub, `org/project/repo` for Azure DevOps. */
  repo: string;
  number: number;
}

const FORMS = 'Use gh:github.com/acme/api#101 (or acme/api#101 for github.com), ado:dev.azure.com/org/project/repo#12, or the address of the pull request.';
const bad = (text: string, why: string): never => {
  throw new ManualReviewError(`"${text}" is not a pull request I can read: ${why}. ${FORMS}`);
};
const NAME = /^[\w.-]+$/;

export function parsePrRef(text: string): PrRef {
  const t = text.trim();
  const web = /^https?:\/\/([^/\s]+)\/(.+)$/i.exec(t);
  if (web !== null) {
    const host = (web[1] as string).toLowerCase();
    const path = (web[2] as string).split(/[?#]/)[0] as string;
    const gh = /^([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?:\/.*)?$/.exec(path);
    if (gh !== null) return { source: `gh:${host}`, repo: `${gh[1]}/${gh[2]}`, number: Number(gh[3]) };
    const ado = /^([\w.-]+)\/([\w.%-]+)\/_git\/([\w.%-]+)\/pullrequest\/(\d+)(?:\/.*)?$/.exec(path);
    if (ado !== null) return { source: `ado:${host}`, repo: `${ado[1]}/${ado[2]}/${ado[3]}`, number: Number(ado[4]) };
    return bad(text, 'the address is not a pull request page');
  }
  const m = /^(?:(gh|ado):([^/\s#]+)\/)?([^#\s]+)#(\d+)$/.exec(t);
  if (m === null) return bad(text, 'expected something like acme/api#101');
  const [, kind, host, path, num] = m as unknown as [string, string | undefined, string | undefined, string, string];
  const number = Number(num);
  if (number < 1) return bad(text, 'the number must be 1 or more');
  const parts = path.split('/');
  if (!parts.every((p) => NAME.test(p))) return bad(text, 'a name has a character that is not allowed');
  const want = kind === 'ado' ? 3 : 2;
  if (parts.length !== want) return bad(text, kind === 'ado' ? 'Azure DevOps needs organisation/project/repository' : 'GitHub needs owner/repository');
  return { source: kind === undefined ? 'gh:github.com' : `${kind}:${host}`, repo: parts.join('/'), number };
}

export interface QueueDeps {
  dataDir: string;
  now: () => number;
  engines: Registry<ReviewEngine>;
  /** What the person typed. */
  pr: string;
  /** Default: the one engine that is installed. */
  engineId?: string;
  /** Default: the engine's own default (`default`). */
  model?: string;
}

export interface QueueResult {
  jobId: string;
  pr: PrRef;
  engineId: string;
  model: string;
  /** The same review was already queued or running: its id, nothing new. */
  alreadyQueued: boolean;
  /** Pause all is on: the job waits for `prdash resume`. */
  paused: boolean;
}

const ACTIVE = new Set(['queued', 'deferred', 'waiting', 'leased', 'running', 'cancel_requested']);

export async function queueManualReview(deps: QueueDeps): Promise<QueueResult> {
  const pr = parsePrRef(deps.pr);
  const installed = deps.engines.list();
  if (installed.length === 0) throw new ManualReviewError('No review engine is installed, so there is nothing to run the review with.');
  const engine = deps.engineId === undefined ? (installed.length === 1 ? installed[0] : undefined) : deps.engines.get(deps.engineId);
  if (engine === undefined) {
    const names = installed.map((e) => e.id).join(', ');
    throw new ManualReviewError(deps.engineId === undefined ? `More than one engine is installed (${names}). Pick one with --engine.` : `There is no engine "${deps.engineId}". Installed: ${names}.`);
  }
  const model = deps.model ?? 'default';

  const check = checkDatabaseVersion({ dataDir: deps.dataDir, migrations: MIGRATIONS, appVersion: '' });
  if (check.kind === 'new') throw new ManualReviewError('There is no database yet. Run `prdash start` first.');
  if (check.kind === 'needs-migration') throw new ManualReviewError('The database needs upgrading before anything can be queued. Run `prdash upgrade`.');
  if (check.kind === 'newer') throw new ManualReviewError('The database was written by a newer version of PR Review Dash than this one. Install that version, or run `prdash rollback`.');
  const db = openExistingDatabase(join(deps.dataDir, 'review-queue.db'));
  if (db === undefined) throw new ManualReviewError('There is no database yet. Run `prdash start` first.');
  try {
    const principal = { id: readPrincipalId(db), kind: 'local' as const };
    const ulid = createUlids({ now: deps.now });
    const queue = createJobQueue({ store: createSqliteJobStore(db), now: deps.now, ulid });
    const paused = isPaused(deps.dataDir);

    const same = (await queue.list({ kind: REVIEW_RUN_KIND })).find((j) => {
      const p = j.payload as ReviewRunPayload;
      return ACTIVE.has(j.state) && p.source === pr.source && p.repo === pr.repo && p.number === pr.number && p.trigger === 'manual';
    });
    if (same !== undefined) return { jobId: same.id, pr, engineId: engine.id, model, alreadyQueued: true, paused };

    // The estimate the job is reserved with: the engine's own, with no run history yet (the ledger will supply it).
    const prompt = `Pull request: ${pr.repo}#${pr.number}\n`;
    const input: ReviewInput = { jobId: 'estimate', worktree: null, contextDir: '/' as AbsPath, model, prompt: { text: prompt, hash: '' }, findingsSchema: {}, env: {} };
    const estimate: CostEstimate = await engine.estimate(input, { recent: () => Promise.resolve([]) });
    const payload: ReviewRunPayload = { source: pr.source, repo: pr.repo, number: pr.number, trigger: 'manual', engineId: engine.id, model, estimate };
    const job = await queue.enqueue(REVIEW_RUN_KIND, REVIEW_RUN_PAYLOAD_VERSION, payload, principal);

    const clock = { now: deps.now, localDay: (at: number = deps.now()): string => new Date(at).toISOString().slice(0, 10) };
    await createActivity({ store: createSqliteActivityStore(db), clock, ids: { ulid } }).recorder.record(
      principal,
      { kind: 'agent-run', runId: job.id, phase: 'queued', trigger: {}, engine: engine.id, model, reason: 'Queued by `prdash run`' },
      `${pr.source}/${pr.repo}#${pr.number}`,
    );
    return { jobId: job.id, pr, engineId: engine.id, model, alreadyQueued: false, paused };
  } finally {
    db.close();
  }
}
