import type {
  AccountRef,
  ChangedPath,
  Check,
  CheckState,
  Comment,
  Iteration,
  MergeRules,
  MergeRulesCause,
  PolicyRequirement,
  PrKey,
  PullRequestDetail,
  Reviewer,
  Thread,
  Vote,
  VoteValue,
  WorkItemLink,
} from '@prdash/contracts';
import type { Static } from '@sinclair/typebox';
import { ConnectorFailure } from '../../domain/errors.js';
import { TRAILER_MEMORY_MAX, extractTrailers, type TrailerMemory } from '../../domain/trailers.js';
import type { AdoClient } from './client.js';
import { isName } from './names.js';
import { ChangeList, CommitList, EvaluationList, IterationList, PrSummary, StatusList, ThreadList, WorkItemBatch, WorkItemRefs, parseResponse } from './schema.js';

/**
 * One Azure DevOps pull request, read and mapped to the platform-neutral detail (F01 T011). A PR is the PR itself, its
 * iterations (revisions), the threads, the policy evaluations, the changes of the last iteration and the linked work items.
 * Azure DevOps gives no PR update time, no line counts per file and no vote times, so those are derived or absent as
 * documented at each place below, and every answer is checked against its schema before any of it is mapped.
 */

export type Pr = Static<typeof PrSummary>;
type Account = Pr['createdBy'];
type ThreadRow = Static<typeof ThreadList>['value'][number];
type IterationRow = Static<typeof IterationList>['value'][number];

export interface PrRef { project: string; repo: string; id: number }

/** `ado:<host>/<Project>/<repo>!<id>` to its parts, or undefined when it is not a key of this source. */
export function parsePrKey(prefix: string, key: string): PrRef | undefined {
  if (!key.startsWith(prefix)) return undefined;
  const m = /^([^/!]+)\/([^/!]+)!(\d+)$/.exec(key.slice(prefix.length));
  if (m?.[1] === undefined || m[2] === undefined || m[3] === undefined || !isName(m[1]) || !isName(m[2])) return undefined;
  return { project: m[1], repo: m[2], id: Number(m[3]) };
}

export const prKeyOf = (prefix: string, pr: Pick<Pr, 'pullRequestId' | 'repository'>): PrKey =>
  `${prefix}${pr.repository.project.name}/${pr.repository.name}!${pr.pullRequestId}` as PrKey;

const must = (iso: string | undefined, what: string): number => {
  const t = iso === undefined ? NaN : Date.parse(iso);
  if (!Number.isFinite(t)) throw new ConnectorFailure('unsupported', `Azure DevOps gave ${what} a time this app does not understand.`);
  return t;
};
const at = (iso: string | null | undefined): number | undefined => {
  const t = iso === undefined || iso === null ? NaN : Date.parse(iso);
  return Number.isFinite(t) ? t : undefined;
};

/** Service identities (build service, app registrations) carry a `svc.` descriptor; everyone else is a person. */
export function account(a: Account | undefined): AccountRef {
  if (a === undefined) return { platformUserId: 'unknown', login: 'unknown', kind: 'person' };
  const login = a.uniqueName !== undefined && a.uniqueName !== '' ? a.uniqueName : (a.displayName ?? a.id);
  return { platformUserId: a.id, login, ...(a.displayName === undefined || a.displayName === '' ? {} : { displayName: a.displayName }), kind: a.descriptor?.startsWith('svc.') === true ? 'service' : 'person' };
}

const base = (id: number, repo: string): string => `/git/repositories/${encodeURIComponent(repo)}/pullRequests/${id}`;
const PAGE = 1000;
const MAX_FILES = 20_000;
/** Iterations whose changes are read to tell which threads are outdated: past this many, the oldest threads are left "not outdated" and a warning says so. */
const MAX_DELTAS = 20;

/** A read that is allowed to be refused: the answer then is `fallback`, because the PR is still worth showing without it. */
async function optional<T>(read: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await read();
  } catch (e) {
    if (e instanceof ConnectorFailure && (e.code === 'no-access' || e.code === 'not-found')) return fallback;
    throw e;
  }
}

export async function readThreads(client: AdoClient, ref: { project: string; repo: string; id: number }, what: string, signal?: AbortSignal): Promise<ThreadRow[]> {
  const res = await client.get(`${base(ref.id, ref.repo)}/threads`, { project: ref.project, what: `the threads of ${what}`, ...(signal === undefined ? {} : { signal }) });
  return parseResponse(ThreadList, `the threads of ${what}`, await res.json()).value;
}

export async function readIterations(client: AdoClient, ref: { project: string; repo: string; id: number }, what: string, signal?: AbortSignal): Promise<IterationRow[]> {
  const res = await client.get(`${base(ref.id, ref.repo)}/iterations`, { project: ref.project, what: `the iterations of ${what}`, ...(signal === undefined ? {} : { signal }) });
  return parseResponse(IterationList, `the iterations of ${what}`, await res.json()).value.sort((a, b) => a.id - b.id);
}

/**
 * When the PR last changed. Azure DevOps has no update time on a PR: it is the latest of its creation, its closing, its
 * newest iteration and its newest thread (a push, a vote, a status change and every comment each leave one).
 */
export function lastActivity(pr: Pick<Pr, 'creationDate' | 'closedDate'>, iterations: readonly IterationRow[], threads: readonly ThreadRow[]): number {
  const times = [at(pr.creationDate), at(pr.closedDate)];
  for (const it of iterations) times.push(at(it.createdDate), at(it.updatedDate));
  for (const t of threads) {
    times.push(at(t.publishedDate), at(t.lastUpdatedDate));
    for (const c of t.comments ?? []) times.push(at(c.publishedDate), at(c.lastContentUpdatedDate));
  }
  return Math.max(...times.filter((x): x is number => x !== undefined));
}

const RESOLVED = new Set(['fixed', 'closed', 'wontfix', 'bydesign', '2', '3', '4', '5']);
const statusOf = (s: string | number | undefined): string => String(s ?? 'active').toLowerCase();
const isSystem = (t: string | number | undefined): boolean => (t !== undefined && String(t).toLowerCase() === 'system') || t === 3;

function mapThreads(rows: readonly ThreadRow[], what: string, outdated: ReadonlySet<number> = new Set()): Thread[] {
  const out: Thread[] = [];
  for (const t of rows) {
    if (t.isDeleted === true) continue;
    const comments: Comment[] = [];
    for (const c of t.comments ?? []) {
      if (c.isDeleted === true || isSystem(c.commentType)) continue;
      const created = must(c.publishedDate, `a comment on ${what}`);
      const edited = at(c.lastContentUpdatedDate);
      comments.push({
        platformId: `${t.id}.${c.id}`,
        author: account(c.author),
        body: c.content ?? '',
        createdAt: created,
        ...(edited !== undefined && edited > created ? { editedAt: edited } : {}),
        ...((c.parentCommentId ?? 0) > 0 ? { inReplyTo: `${t.id}.${c.parentCommentId}` } : {}),
      });
    }
    // A thread of system comments only (a push, a vote, a status change) is not a conversation.
    if (comments.length === 0) continue;
    const ctx = t.threadContext ?? undefined;
    const right = ctx?.rightFileStart ?? undefined;
    const left = ctx?.leftFileStart ?? undefined;
    const line = right?.line ?? left?.line;
    const revision = t.pullRequestThreadContext?.iterationContext?.secondComparingIteration;
    out.push({
      platformId: String(t.id),
      kind: ctx?.filePath === undefined ? 'issue' : 'review',
      ...(ctx?.filePath === undefined ? {} : { path: ctx.filePath.replace(/^\//, '') }),
      ...(ctx?.filePath === undefined || line === undefined ? {} : { line }),
      ...(ctx?.filePath === undefined ? {} : { side: right === undefined && left !== undefined ? ('base' as const) : ('head' as const) }),
      ...(revision === undefined ? {} : { revisionId: String(revision) }),
      resolved: RESOLVED.has(statusOf(t.status)),
      outdated: outdated.has(t.id),
      comments,
    });
  }
  return out;
}

const VOTES: Record<number, VoteValue> = { 10: 'approved', 5: 'approved', '-5': 'waiting', '-10': 'rejected' };

/**
 * The vote times: a vote leaves a system thread (`CodeReviewThreadType: VoteUpdate`, `CodeReviewVoteResult`) written by the
 * voter. The reviewer record itself carries no time.
 */
function voteTimes(rows: readonly ThreadRow[]): Map<string, { at: number; result: string }> {
  const out = new Map<string, { at: number; result: string }>();
  for (const t of rows) {
    if (String(t.properties?.['CodeReviewThreadType']?.$value) !== 'VoteUpdate') continue;
    const who = t.comments?.[0]?.author?.id;
    const when = at(t.publishedDate) ?? at(t.comments?.[0]?.publishedDate);
    if (who === undefined || when === undefined) continue;
    const held = out.get(who);
    if (held === undefined || when >= held.at) out.set(who, { at: when, result: String(t.properties?.['CodeReviewVoteResult']?.$value ?? '') });
  }
  return out;
}

function mapVotes(pr: Pr, rows: readonly ThreadRow[], iterations: readonly IterationRow[], created: number): Vote[] {
  const times = voteTimes(rows);
  const latest = iterations.at(-1);
  const out: Vote[] = [];
  for (const r of pr.reviewers ?? []) {
    const value = VOTES[r.vote];
    if (value === undefined) continue;
    const seen = times.get(r.id);
    // The time of the vote is only known when its system thread says it was this vote; otherwise the PR's creation is the
    // earliest it can have been, and it is not called stale on a guess.
    const known = seen !== undefined && seen.result === String(r.vote) ? seen.at : undefined;
    const on = known === undefined ? undefined : [...iterations].reverse().find((it) => at(it.createdDate) !== undefined && (at(it.createdDate) as number) <= known);
    out.push({
      reviewerRef: r.id,
      value,
      platformValue: String(r.vote),
      votedAt: known ?? created,
      ...(on === undefined ? {} : { revisionId: String(on.id) }),
      stale: on !== undefined && latest !== undefined && on.id < latest.id,
    });
  }
  return out;
}

function mapReviewers(pr: Pr): Reviewer[] {
  return (pr.reviewers ?? []).map((r): Reviewer => {
    const group = r.isContainer === true;
    const login = group ? (r.displayName ?? r.id) : (r.uniqueName ?? r.displayName ?? r.id);
    return { reviewerRef: r.id, kind: group ? 'group' : 'account', login, required: r.isRequired === true };
  });
}

const POLICY_KIND: Record<string, PolicyRequirement['kind']> = {
  'fa4e907d-c16b-4a4c-9dfa-4906e5d171dd': 'min-reviewers',
  'fd2167ab-b0be-447a-8ec8-39368250530e': 'required-reviewers',
  '0609b952-1397-4640-95ec-e00a01b2c241': 'build',
  'c6a1889d-b943-4856-b76f-9e46bb6b0df2': 'comments-resolved',
  '40e92b44-2fe1-4dd6-b3d8-74a9c21d0c6e': 'work-item',
};
const POLICY_STATE: Record<string, PolicyRequirement['state']> = { approved: 'satisfied', rejected: 'failing', broken: 'failing', running: 'pending', queued: 'pending', notapplicable: 'not-applicable' };
const CHECK_STATE: Record<string, CheckState> = { approved: 'success', rejected: 'failure', broken: 'failure', running: 'pending', queued: 'pending', notapplicable: 'skipped' };

function mapPolicies(rows: Static<typeof EvaluationList>['value'], revisionId: string, reviewers: readonly Reviewer[]): { policies: PolicyRequirement[]; checks: Check[] } {
  const policies: PolicyRequirement[] = [];
  const checks: Check[] = [];
  for (const e of rows) {
    if (e.configuration.isEnabled === false) continue;
    const kind = POLICY_KIND[e.configuration.type.id.toLowerCase()] ?? 'other';
    const settings = e.configuration.settings ?? {};
    const typeName = e.configuration.type.displayName ?? 'Policy';
    const name = kind === 'build' && typeof settings['displayName'] === 'string' && settings['displayName'] !== '' ? settings['displayName'] : typeName;
    const blocking = e.configuration.isBlocking === true;
    const status = e.status.toLowerCase();
    const paths = kind === 'required-reviewers' && Array.isArray(settings['filenamePatterns']) ? settings['filenamePatterns'].filter((p): p is string => typeof p === 'string' && p !== '') : [];
    const count = kind === 'min-reviewers' && typeof settings['minimumApproverCount'] === 'number' ? settings['minimumApproverCount'] : undefined;
    const authorCounts = kind === 'min-reviewers' && typeof settings['creatorVoteCounts'] === 'boolean' ? settings['creatorVoteCounts'] : undefined;
    // Who must approve: the identities the policy names, as the PR's own reviewer list knows them (the service adds a required reviewer to the PR).
    const named = kind === 'required-reviewers' && Array.isArray(settings['requiredReviewerIds']) ? settings['requiredReviewerIds'].filter((id): id is string => typeof id === 'string' && id !== '') : [];
    const who = named.map((id) => ({ reviewerRef: id, login: reviewers.find((r) => r.reviewerRef === id)?.login ?? id }));
    policies.push({
      name, kind, state: POLICY_STATE[status] ?? 'pending', blocking, ...(paths.length === 0 ? {} : { requiredPaths: paths }),
      ...(count === undefined ? {} : { approvalsRequired: count }), ...(authorCounts === undefined ? {} : { authorCounts }), ...(who.length === 0 ? {} : { requiredReviewers: who }),
    });
    if (kind === 'build') {
      const started = at(e.startedDate);
      const completed = at(e.completedDate);
      checks.push({ name, state: CHECK_STATE[status] ?? 'neutral', required: blocking, revisionId, ...(started === undefined ? {} : { startedAt: started }), ...(completed === undefined ? {} : { completedAt: completed }) });
    }
  }
  return { policies, checks };
}

type Evaluations = { rows: Static<typeof EvaluationList>['value']; cause?: MergeRulesCause };

/**
 * The policy evaluations of the PR: what the branch requires and how far the PR is. A read that fails is not "no policies": the rules are then
 * `unreadable` with the cause, and the checklist says not known (the whole PR is not failed for it). The rate limit, single sign-on and a bad
 * credential still fail the read, as they do for every call.
 */
async function readEvaluations(client: AdoClient, pr: Pr, what: string): Promise<Evaluations> {
  try {
    const artifact = pr.artifactId ?? `vstfs:///CodeReview/CodeReviewId/${pr.repository.project.id}/${pr.pullRequestId}`;
    const res = await client.get('/policy/evaluations', { project: pr.repository.project.id, what: `the policies of ${what}`, version: 'preview', query: { artifactId: artifact } });
    return { rows: parseResponse(EvaluationList, `the policies of ${what}`, await res.json()).value };
  } catch (e) {
    const cause = e instanceof ConnectorFailure ? CAUSE[e.code] : undefined;
    if (cause === undefined) throw e;
    return { rows: [], cause };
  }
}

const CAUSE: Partial<Record<ConnectorFailure['code'], MergeRulesCause>> = { 'no-access': 'no-access', 'not-found': 'not-found', unsupported: 'not-supported', unreachable: 'failed' };

/** What was read of the branch's policies. A branch with none is `read` with nothing required; a failed read is `unreadable`, never that. */
function mergeRulesOf(evaluations: Evaluations): MergeRules {
  if (evaluations.cause !== undefined) return { state: 'unreadable', cause: evaluations.cause };
  const enabled = evaluations.rows.filter((e) => e.configuration.isEnabled !== false);
  const minimum = enabled.filter((e) => POLICY_KIND[e.configuration.type.id.toLowerCase()] === 'min-reviewers');
  return {
    state: 'read',
    // Approvals are reset by a push when any minimum-reviewers policy says so.
    staleApprovalsDismissed: minimum.some((e) => e.configuration.settings?.['resetOnSourcePush'] === true),
    threadResolutionRequired: enabled.some((e) => POLICY_KIND[e.configuration.type.id.toLowerCase()] === 'comments-resolved'),
  };
}

const STATUS_STATE: Record<string, CheckState> = { succeeded: 'success', pending: 'pending', failed: 'failure', error: 'failure', notapplicable: 'skipped', notset: 'neutral' };

/** The statuses outside services posted to the PR (a build system, a scanner), as checks. None blocks the merge unless a policy says so, and the policy's own check is separate. */
async function readStatuses(client: AdoClient, ref: PrRef, revisionId: string, what: string): Promise<Check[]> {
  const rows = await optional(async () => parseResponse(StatusList, `the statuses of ${what}`, await (await client.get(`${base(ref.id, ref.repo)}/statuses`, { project: ref.project, what: `the statuses of ${what}` })).json()).value, []);
  return rows.map((s): Check => {
    const genre = s.context.genre === undefined || s.context.genre === null || s.context.genre === '' ? 'external' : s.context.genre;
    const started = at(s.creationDate);
    return { name: `${genre}/${s.context.name}`, state: STATUS_STATE[s.state.toLowerCase()] ?? 'neutral', required: false, revisionId, ...(started === undefined ? {} : { startedAt: started }) };
  });
}

/**
 * Azure DevOps never calls a thread outdated, so it is derived the way a reviewer would see it: a thread on a file, written on
 * an iteration before the latest, is outdated when a later iteration changed that file. That costs one read of the changes
 * between two iterations (`$compareTo`) for each iteration after the oldest thread's, and none when every thread is on the
 * latest iteration.
 */
async function readOutdated(client: AdoClient, ref: PrRef, rows: readonly ThreadRow[], latest: number | undefined, what: string, log: Log): Promise<Set<number>> {
  const out = new Set<number>();
  if (latest === undefined) return out;
  const candidates = rows.flatMap((t) => {
    const anchor = t.pullRequestThreadContext?.iterationContext?.secondComparingIteration;
    const path = t.threadContext?.filePath;
    return t.isDeleted === true || anchor === undefined || path === undefined || anchor >= latest ? [] : [{ id: t.id, anchor, path: path.replace(/^\//, '') }];
  });
  if (candidates.length === 0) return out;
  const oldest = Math.min(...candidates.map((c) => c.anchor));
  const first = Math.max(oldest + 1, latest - MAX_DELTAS + 1);
  if (first > oldest + 1) log.warn('ado.outdated.truncated', { pr: ref.id, iterations: latest - oldest, read: MAX_DELTAS });
  const ids = Array.from({ length: latest - first + 1 }, (_, i) => first + i);
  const deltas = new Map(await Promise.all(ids.map(async (k) => [k, new Set((await readChanges(client, ref, k, what, log, k - 1)).map((c) => c.path))] as const)));
  for (const c of candidates) if (ids.some((k) => k > c.anchor && deltas.get(k)?.has(c.path) === true)) out.add(c.id);
  return out;
}

const fileStatus = (t: string | number): ChangedPath['status'] => {
  const s = String(t).toLowerCase();
  if (s.includes('rename')) return 'renamed';
  if (s.includes('delete') && !s.includes('undelete')) return 'removed';
  if (s.includes('add') || s.includes('undelete')) return 'added';
  return 'modified';
};

async function readChanges(client: AdoClient, ref: PrRef, iteration: number, what: string, log: Log, compareTo = 0): Promise<ChangedPath[]> {
  const out: ChangedPath[] = [];
  let skip = 0;
  for (let n = 0; n < 100; n++) {
    const res = await client.get(`${base(ref.id, ref.repo)}/iterations/${iteration}/changes`, {
      project: ref.project,
      what: `the files of ${what}`,
      query: { $top: String(PAGE), $skip: String(skip), $compareTo: String(compareTo) },
    });
    const body = parseResponse(ChangeList, `the files of ${what}`, await res.json());
    for (const c of body.changeEntries) {
      const path = c.item?.path;
      if (path === undefined || path === '') continue;
      // This API gives no line counts: they are left out, which means unknown (never 0), and the PR's size is its file count.
      out.push({
        path: path.replace(/^\//, ''),
        ...(c.originalPath === undefined || c.originalPath === '' ? {} : { oldPath: c.originalPath.replace(/^\//, '') }),
        status: fileStatus(c.changeType),
        revisionId: String(iteration),
      });
    }
    if (out.length >= MAX_FILES) {
      log.warn('ado.changes.truncated', { pr: ref.id, files: MAX_FILES });
      break;
    }
    const next = body.nextSkip ?? 0;
    if (next <= skip) break;
    skip = next;
  }
  return out;
}

async function readWorkItems(client: AdoClient, ref: PrRef, web: { base: string; project: string }, what: string): Promise<WorkItemLink[]> {
  const refs = await optional(async () => parseResponse(WorkItemRefs, `the work items of ${what}`, await (await client.get(`${base(ref.id, ref.repo)}/workitems`, { project: ref.project, what: `the work items of ${what}` })).json()).value, []);
  const ids = refs.map((r) => Number(r.id));
  const out: WorkItemLink[] = [];
  const fields = 'System.Title,System.State,System.WorkItemType,Microsoft.VSTS.Common.Priority,System.Tags';
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    // A work item the credential cannot read, or one that was deleted, comes back as null with `errorPolicy=omit`.
    const rows = await optional(
      async () => parseResponse(WorkItemBatch, `the work items of ${what}`, await (await client.get('/wit/workitems', { project: ref.project, what: `the work items of ${what}`, query: { ids: chunk.join(','), fields, errorPolicy: 'omit' } })).json()).value,
      chunk.map(() => null),
    );
    chunk.forEach((id, k) => {
      const row = rows[k] ?? null;
      const f = row?.fields ?? {};
      const str = (key: string): string | undefined => (typeof f[key] === 'string' && f[key] !== '' ? (f[key] as string) : undefined);
      const priority = f['Microsoft.VSTS.Common.Priority'];
      out.push({
        ref: String(id),
        title: str('System.Title') ?? `Work item ${id}`,
        state: str('System.State') ?? 'unknown',
        ...(str('System.WorkItemType') === undefined ? {} : { type: str('System.WorkItemType') as string }),
        ...(typeof priority === 'number' ? { priority } : {}),
        tags: (str('System.Tags') ?? '').split(';').map((t) => t.trim()).filter((t) => t !== ''),
        url: `${web.base}/${encodeURIComponent(web.project)}/_workitems/edit/${id}`,
      });
    });
  }
  return out;
}

export interface Log { warn(msg: string, f?: Record<string, unknown>): void }

const COMMITS_PAGE = 100;

/**
 * The trailer lines of a PR's commits (F04): the first 100 commits, one request, read again only when the head moved (the memory is the
 * connector's own, so a restart reads once more). `undefined` is not read: a token that cannot see the commits; a commit whose message
 * the list cut, since trailers are at the end of a message; or more than 100 commits and none of the first 100 carries a trailer.
 * Azure DevOps has no PR assignee, so `assignees` is never set here.
 */
async function readTrailers(client: AdoClient, ref: PrRef, head: string, what: string, memory: TrailerMemory | undefined): Promise<string[] | undefined> {
  const key = `${ref.project}/${ref.repo}!${ref.id}`;
  const known = memory?.get(key);
  if (known !== undefined && known.sha === head) return known.lines;
  const lines = await optional(async (): Promise<string[] | undefined> => {
    const res = await client.get(`${base(ref.id, ref.repo)}/commits`, { project: ref.project, what: `the commits of ${what}`, query: { $top: String(COMMITS_PAGE) } });
    const commits = parseResponse(CommitList, `the commits of ${what}`, await res.json()).value;
    // A message the list cut has lost its trailers: the whole read is unknown unless the commits that were whole carry some.
    const cut = commits.some((c) => c.commentTruncated === true);
    const found = extractTrailers(commits.filter((c) => c.commentTruncated !== true).map((c) => c.comment ?? ''));
    const more = (res.headers.get('x-ms-continuationtoken') ?? '') !== '';
    return found.length === 0 && (cut || more) ? undefined : found;
  }, undefined);
  if (memory !== undefined) {
    if (memory.size >= TRAILER_MEMORY_MAX) memory.delete(memory.keys().next().value as string);
    memory.set(key, { sha: head, lines });
  }
  return lines;
}

export async function readPullRequest(client: AdoClient, o: { prefix: string; webBase: string; prKey: PrKey; log: Log; trailerMemory?: TrailerMemory }): Promise<PullRequestDetail> {
  const ref = parsePrKey(o.prefix, o.prKey);
  if (ref === undefined) throw new ConnectorFailure('not-found', `${o.prKey} is not a pull request of this Azure DevOps source.`);
  const what = `pull request ${ref.project}/${ref.repo}!${ref.id}`;

  const pr = parseResponse(PrSummary, what, await (await client.get(base(ref.id, ref.repo), { project: ref.project, what })).json());
  // From here on the ids the PR itself reported are used: a renamed repository still answers to its old name, a rename later does not matter.
  const at2 = { project: pr.repository.project.id, repo: pr.repository.id, id: pr.pullRequestId };
  const [iterations, threadRows, evaluations, workItems] = await Promise.all([
    readIterations(client, at2, what),
    readThreads(client, at2, what),
    readEvaluations(client, pr, what),
    readWorkItems(client, at2, { base: o.webBase, project: pr.repository.project.name }, what),
  ]);

  const last = iterations.at(-1);
  const created = must(pr.creationDate, what);
  const closed = at(pr.closedDate);
  const revisionId = last === undefined ? '0' : String(last.id);
  const files = last === undefined ? [] : await readChanges(client, { ...at2, project: pr.repository.project.id }, last.id, what, o.log);
  const [statuses, outdated] = await Promise.all([
    readStatuses(client, { ...at2, project: pr.repository.project.id }, revisionId, what),
    readOutdated(client, { ...at2, project: pr.repository.project.id }, threadRows, last?.id, what, o.log),
  ]);
  const reviewers = mapReviewers(pr);
  const mapped = mapPolicies(evaluations.rows, revisionId, reviewers);
  const policies = mapped.policies;
  const checks = [...mapped.checks, ...statuses];
  const state = pr.status === 'completed' ? 'merged' : pr.status === 'abandoned' ? 'closed' : 'open';
  const headSha = pr.lastMergeSourceCommit?.commitId ?? last?.sourceRefCommit?.commitId;
  if (headSha === undefined) throw new ConnectorFailure('unsupported', `Azure DevOps did not say which commit ${what} is at.`);
  const commitTrailers = await readTrailers(client, { ...at2, project: pr.repository.project.id }, headSha, what, o.trailerMemory);
  const revisions: Iteration[] = iterations.map((it) => ({
    revisionId: String(it.id),
    kind: 'iteration',
    sha: it.sourceRefCommit?.commitId ?? '',
    pushedAt: must(it.createdDate, `an iteration of ${what}`),
    forcePush: it.reason === 'forcePush' || it.reason === 'rebase',
  }));

  return {
    prKey: o.prKey,
    platformId: String(pr.pullRequestId),
    repo: `${pr.repository.project.name}/${pr.repository.name}`,
    number: pr.pullRequestId,
    state,
    draft: pr.isDraft === true,
    title: pr.title,
    body: pr.description ?? '',
    author: account(pr.createdBy),
    baseRef: pr.targetRefName.replace(/^refs\/heads\//, ''),
    headRef: pr.sourceRefName.replace(/^refs\/heads\//, ''),
    headSha,
    createdAt: created,
    updatedAt: lastActivity(pr, iterations, threadRows),
    ...(state === 'open' || closed === undefined ? {} : { closedAt: closed }),
    ...(state === 'merged' && closed !== undefined ? { mergedAt: closed } : {}),
    mergeable: pr.mergeStatus === 'succeeded' ? 'mergeable' : pr.mergeStatus === 'conflicts' ? 'conflicting' : 'unknown',
    labels: (pr.labels ?? []).filter((l) => l.active !== false).map((l) => l.name),
    reviewers,
    threads: mapThreads(threadRows, what, outdated),
    votes: mapVotes(pr, threadRows, iterations, created),
    checks,
    policies,
    mergeRules: mergeRulesOf(evaluations),
    revisions,
    files,
    workItems,
    ...(commitTrailers === undefined ? {} : { commitTrailers }),
  };
}
