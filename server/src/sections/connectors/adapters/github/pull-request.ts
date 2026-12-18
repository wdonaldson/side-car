import type { AccountRef, ChangedPath, Check, CheckState, Iteration, MergeRules, MergeRulesCause, PolicyRequirement, PrKey, PullRequestDetail, Reviewer, Thread, Vote, VoteValue, WorkItemLink } from '@prdash/contracts';
import type { Static, TArray, TSchema } from '@sinclair/typebox';
import { ConnectorFailure } from '../../domain/errors.js';
import { TRAILER_MEMORY_MAX, extractTrailers, type TrailerMemory } from '../../domain/trailers.js';
import type { GithubClient } from './client.js';
import { isName } from './names.js';
import {
  CheckRunsPage, CommitList, FileList, GqlMergeState, GqlPrDetail, GqlThread, GqlThreadComments, IssueCommentList, ProtectionResponse, PullResponse, ReviewList, RuleList, StatusPage, parseResponse,
} from './schema.js';

/**
 * A pull request's whole state from GitHub (F01 T010): REST for the PR, its reviews, files, comments, check runs, commit
 * statuses and merge requirements; one GraphQL query for review threads (REST has no resolved state), the issues it closes and
 * the force pushes of its head branch. Everything is validated against a schema before it is mapped, and mapped to the
 * neutral model: no GitHub shape leaves this file.
 */

const PER_PAGE = 100;

/**
 * GitHub's own answer to what a PR needs before it can merge (F05 T004, #52): the decision on its reviews, the merge state, whether auto-merge is on,
 * and each check on the head commit with the platform's flag for "required for this PR". Readable by anyone who can read the repository, unlike the
 * branch protection REST reads. `isRequired` takes the PR's own number: given another number, or none, every check reads as not required, which
 * would look like a PR with nothing to wait for. A commit status needs the same argument.
 */
const CHECK_CONTEXTS = `{
                pageInfo { hasNextPage endCursor }
                nodes {
                  __typename
                  ... on CheckRun { name isRequired(pullRequestNumber: $number) }
                  ... on StatusContext { context isRequired(pullRequestNumber: $number) }
                }
              }`;
const MERGE_STATE_FIELDS = `      reviewDecision @include(if: $withState)
      mergeStateStatus @include(if: $withState)
      autoMergeRequest @include(if: $withState) { enabledAt }
      commits(last: 1) @include(if: $withState) {
        nodes { commit { oid statusCheckRollup { contexts(first: 100) ${CHECK_CONTEXTS} } } }
      }
`;

const detailQuery = (state: boolean): string => `query PrDetail($owner: String!, $name: String!, $number: Int!, $after: String${state ? ', $withState: Boolean!' : ''}) {
  rateLimit { cost limit remaining resetAt }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
${state ? MERGE_STATE_FIELDS : ''}      reviewThreads(first: 50, after: $after) {
        totalCount
        pageInfo { hasNextPage endCursor }
        nodes {
          id isResolved isOutdated path line originalLine diffSide
          resolvedBy { __typename login id }
          comments(first: 100) {
            totalCount
            pageInfo { hasNextPage endCursor }
            nodes {
              id body createdAt lastEditedAt
              author { __typename login ... on User { id } ... on Bot { id } }
              replyTo { id }
              originalCommit { oid }
            }
          }
        }
      }
      closingIssuesReferences(first: 20) {
        nodes { number title state url repository { nameWithOwner } labels(first: 20) { nodes { name } } }
      }
      timelineItems(first: 100, itemTypes: [HEAD_REF_FORCE_PUSHED_EVENT]) {
        nodes { __typename ... on HeadRefForcePushedEvent { createdAt afterCommit { oid } } }
      }
    }
  }
}`;

/**
 * The PR's threads, closing issues and force pushes, and (F05 T004) GitHub's own merge state on the first page: one query per PR. A server that
 * does not know the merge state's fields (an older GitHub Enterprise Server) is asked again without them.
 */
export const PR_DETAIL_QUERY = detailQuery(true);
export const PR_DETAIL_QUERY_BASIC = detailQuery(false);

/** The checks of a PR's head commit past the first hundred, one page at a time (rare: a PR with over a hundred checks). */
export const PR_MERGE_STATE_QUERY = `query PrMergeState($owner: String!, $name: String!, $number: Int!, $checksAfter: String) {
  rateLimit { cost limit remaining resetAt }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      commits(last: 1) {
        nodes { commit { oid statusCheckRollup { contexts(first: 100, after: $checksAfter) ${CHECK_CONTEXTS} } } }
      }
    }
  }
}`;

/** The rest of one long thread: GitHub gives a thread's comments 100 at a time, and each page is a read that costs a point. */
export const THREAD_COMMENTS_QUERY = `query ThreadComments($id: ID!, $after: String) {
  rateLimit { cost limit remaining resetAt }
  node(id: $id) {
    ... on PullRequestReviewThread {
      comments(first: 100, after: $after) {
        totalCount
        pageInfo { hasNextPage endCursor }
        nodes {
          id body createdAt lastEditedAt
          author { __typename login ... on User { id } ... on Bot { id } }
          replyTo { id }
          originalCommit { oid }
        }
      }
    }
  }
}`;

const GHOST: AccountRef = { platformUserId: 'ghost', login: 'ghost', kind: 'person' };
const MAX_THREAD_PAGES = 40;
/** 100 comments a page: 5,000 comments in one thread is far past any review, and the read stops there, says so, and keeps what it has. */
const MAX_COMMENT_PAGES = 50;

const at = (iso: string | null | undefined): number | undefined => {
  if (iso === null || iso === undefined) return undefined;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : undefined;
};
const must = (iso: string, what: string): number => {
  const t = at(iso);
  if (t === undefined) throw new ConnectorFailure('unsupported', `GitHub sent ${what} a time this app does not understand.`);
  return t;
};

const account = (a: { login: string; node_id: string; type: string } | null): AccountRef =>
  a === null ? GHOST : { platformUserId: a.node_id, login: a.login, kind: a.type === 'Bot' ? 'bot' : 'person' };
const gqlAccount = (a: { __typename: string; login: string; id?: string | undefined } | null): AccountRef =>
  a === null ? GHOST : { platformUserId: a.id ?? a.login, login: a.login, kind: a.__typename === 'Bot' ? 'bot' : 'person' };

/** `gh:<host>/<owner>/<repo>#<n>`, or undefined for a key that is not this host's. */
export function parsePrKey(host: string, key: string): { owner: string; repo: string; number: number } | undefined {
  const m = /^gh:([^/]+)\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)#(\d+)$/.exec(key);
  if (m?.[1] !== host || m[2] === undefined || m[3] === undefined || m[4] === undefined || !isName(m[2]) || !isName(m[3])) return undefined;
  return { owner: m[2], repo: m[3], number: Number(m[4]) };
}

async function all<T extends TSchema>(client: GithubClient, path: string, schema: TArray<T>, what: string): Promise<Static<T>[]> {
  const out: Static<T>[] = [];
  for await (const page of client.pages(`${path}${path.includes('?') ? '&' : '?'}per_page=${PER_PAGE}`, { what })) out.push(...parseResponse(schema, what, page));
  return out;
}

/** What GitHub refuses a token without the right to see it is not a failure of the PR read: it is "no requirements known". */
async function optional<T>(read: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await read();
  } catch (e) {
    if (e instanceof ConnectorFailure && (e.code === 'no-access' || e.code === 'not-found')) return fallback;
    throw e;
  }
}

const checkState = (status: string, conclusion: string | null): CheckState => {
  if (status !== 'completed') return 'pending';
  switch (conclusion) {
    case 'success': return 'success';
    case 'neutral': case 'stale': return 'neutral';
    case 'skipped': return 'skipped';
    default: return 'failure'; // failure, timed_out, cancelled, action_required, startup_failure: none of them let a PR merge
  }
};

const statusState = (state: string): CheckState => (state === 'success' ? 'success' : state === 'pending' ? 'pending' : 'failure');

const VOTES: Record<string, VoteValue> = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes-requested', COMMENTED: 'commented', DISMISSED: 'none' };

export interface Requirements {
  checks: Set<string>;
  approvals: number;
  threadResolution: boolean;
  codeOwners: boolean;
  /** A push dismisses earlier approvals. True when any source that answered says so. */
  staleDismissed: boolean;
  /** The branch must be up to date before merging (strict required checks). */
  upToDate: boolean;
  /** Classic branch protection: read, `none` (GitHub says the branch is not protected) or `denied` (the token may not read it). */
  protection: 'read' | 'none' | 'denied';
  /** Rulesets: read, or `denied`. */
  rules: 'read' | 'denied';
  /** Why a source could not be read, in the connectors' own codes. */
  denied?: MergeRulesCause;
}

/**
 * Branch protection (a repo admin sees it) and rulesets (anyone who can read the repo): either, both, or neither. A source the token may not read
 * is recorded as such, not read as "nothing required": the caller says `partial` or `unreadable`, never a PR with no rules.
 */
export async function readRequirements(client: GithubClient, owner: string, repo: string, base: string): Promise<Requirements> {
  const what = `the merge requirements of ${owner}/${repo}`;
  const branch = base.split('/').map(encodeURIComponent).join('/');
  const req: Requirements = { checks: new Set(), approvals: 0, threadResolution: false, codeOwners: false, staleDismissed: false, upToDate: false, protection: 'read', rules: 'read' };
  const deny = (e: unknown): MergeRulesCause | undefined => (e instanceof ConnectorFailure && (e.code === 'no-access' || e.code === 'not-found') ? e.code : undefined);
  let protection: Static<typeof ProtectionResponse> | undefined;
  try {
    protection = parseResponse(ProtectionResponse, what, await (await client.get(`/repos/${owner}/${repo}/branches/${branch}/protection`, { what })).json());
  } catch (e) {
    const cause = deny(e);
    if (cause === undefined) throw e;
    // 404 is GitHub's "branch not protected"; 403 is a token that may not read protection.
    req.protection = cause === 'not-found' ? 'none' : 'denied';
    if (cause === 'no-access') req.denied = cause;
  }
  if (protection !== undefined) {
    for (const c of protection.required_status_checks?.contexts ?? []) req.checks.add(c);
    for (const c of protection.required_status_checks?.checks ?? []) req.checks.add(c.context);
    req.approvals = Math.max(req.approvals, protection.required_pull_request_reviews?.required_approving_review_count ?? 0);
    req.threadResolution ||= protection.required_conversation_resolution?.enabled === true;
    req.codeOwners ||= protection.required_pull_request_reviews?.require_code_owner_reviews === true;
    req.staleDismissed ||= protection.required_pull_request_reviews?.dismiss_stale_reviews === true;
    req.upToDate ||= protection.required_status_checks?.strict === true;
  }
  let rules: Static<typeof RuleList> = [];
  try {
    rules = parseResponse(RuleList, what, await (await client.get(`/repos/${owner}/${repo}/rules/branches/${branch}`, { what })).json());
  } catch (e) {
    const cause = deny(e);
    if (cause === undefined) throw e;
    req.rules = 'denied';
    req.denied ??= cause;
  }
  for (const rule of rules) {
    const p = rule.parameters ?? {};
    if (rule.type === 'required_status_checks') {
      if (Array.isArray(p['required_status_checks'])) {
        for (const c of p['required_status_checks']) if (typeof c === 'object' && c !== null && typeof (c as { context?: unknown }).context === 'string') req.checks.add((c as { context: string }).context);
      }
      req.upToDate ||= p['strict_required_status_checks_policy'] === true;
    }
    if (rule.type === 'pull_request') {
      if (typeof p['required_approving_review_count'] === 'number') req.approvals = Math.max(req.approvals, p['required_approving_review_count']);
      req.threadResolution ||= p['required_review_thread_resolution'] === true;
      req.codeOwners ||= p['require_code_owner_review'] === true;
      req.staleDismissed ||= p['dismiss_stale_reviews_on_push'] === true;
    }
  }
  return req;
}

/** What GitHub's own merge state says about whether the rules the REST reads gave are all of them. */
const ALL_MET = new Set(['CLEAN', 'UNSTABLE', 'HAS_HOOKS']);

/**
 * What was read of the rules for the PR's branch, for the readiness checklist. A source that could not be read is `partial` or `unreadable`, never
 * "nothing required". Two corrections come from GitHub's merge state, the only account of the rules a non-admin token has:
 *  - rules not fully read, but GitHub says every requirement is met (clean): nothing unseen is missing, so the rules are `read`;
 *  - the branch "not protected" (a 404, which GitHub also answers a token that may not read protection) while GitHub says the PR is blocked:
 *    the blocker may be a protection that was not seen, so the rules are `partial`.
 * A setting no source gave (stale approvals, up to date, threads) is left out: absent means not known, never false.
 */
export function mergeRulesOf(req: Requirements, merge: MergeState | undefined, head: string): MergeRules {
  const known = merge !== undefined && merge.headSha === head ? merge : undefined;
  const clean = known !== undefined && ALL_MET.has(known.mergeStateStatus);
  const protection = req.protection === 'none' && known?.mergeStateStatus === 'BLOCKED' ? 'denied' : req.protection;
  const unread = (protection === 'denied' ? 1 : 0) + (req.rules === 'denied' ? 1 : 0);
  // BEHIND is only ever said of a branch that must be up to date, so it also tells a hidden protection's setting.
  const behind = known?.mergeStateStatus === 'BEHIND';
  const upToDate = behind ? { upToDateRequired: true as const } : {};
  // Every source answered: a setting none of them turned on is off. Otherwise only what a source turned on is known.
  // The checks beyond the pages read are unseen: a required one may be among them, so the answer says the read was cut.
  const cut = known !== undefined && !known.complete ? { checksComplete: false as const } : {};
  if (unread === 0) return { state: 'read', ...settings(req, true), ...upToDate, ...behindOf(known, req), ...cut };
  if (clean) return { state: 'read', ...settings(req, false), ...behindOf(known, req), ...cut };
  return { state: unread === 2 ? 'unreadable' : 'partial', cause: req.denied ?? 'not-found', ...settings(req, false), ...upToDate, ...behindOf(known, req), ...cut };
}

/** Is the head behind its base: GitHub says BEHIND when it is; with the branch required up to date, a clean state says it is not. Otherwise not known. */
function behindOf(known: MergeState | undefined, req: Requirements): { behind?: boolean } {
  if (known === undefined) return {};
  if (known.mergeStateStatus === 'BEHIND') return { behind: true };
  return req.upToDate && ALL_MET.has(known.mergeStateStatus) ? { behind: false } : {};
}

/** The settings the sources that answered give; `all`: every source answered, so a setting none of them turned on is off. */
function settings(req: Requirements, all: boolean): Pick<MergeRules, 'staleApprovalsDismissed' | 'upToDateRequired' | 'threadResolutionRequired'> {
  const flag = (on: boolean): boolean | undefined => (on ? true : all ? false : undefined);
  const stale = flag(req.staleDismissed);
  const upToDate = flag(req.upToDate);
  const threads = flag(req.threadResolution);
  return { ...(stale === undefined ? {} : { staleApprovalsDismissed: stale }), ...(upToDate === undefined ? {} : { upToDateRequired: upToDate }), ...(threads === undefined ? {} : { threadResolutionRequired: threads }) };
}

/** The commits are not read below this share of the allowance: the PR read goes on without them. */
const COMMITS_RESERVE = 0.1;

/**
 * The trailer lines of a PR's commits (F04): the first 100 commits, one request, read again only when the head moved (the memory is the
 * connector's own, so a restart reads once more) and only while the rate allowance is above its reserve. `undefined` is not read:
 * the reserve, a token that cannot see the commits, or more than 100 commits and none of the first 100 carries a trailer, since the rest
 * might. A PR that does carry trailers in the first 100 reports them, since what was found is true whatever follows.
 */
async function readTrailers(client: GithubClient, base: string, number: number, head: string, what: string, memory: TrailerMemory | undefined): Promise<string[] | undefined> {
  const key = `${base}#${number}`;
  const known = memory?.get(key);
  if (known !== undefined && known.sha === head) return known.lines;
  const budget = client.budget();
  if (budget.limit !== undefined && budget.limit > 0 && budget.remaining / budget.limit < COMMITS_RESERVE) return undefined;
  const lines = await optional(async (): Promise<string[] | undefined> => {
    const res = await client.get(`${base}/pulls/${number}/commits?per_page=${PER_PAGE}`, { what: `the commits of ${what}` });
    const commits = parseResponse(CommitList, `the commits of ${what}`, await res.json());
    const found = extractTrailers(commits.map((c) => c.commit.message));
    const more = /rel="next"/.test(res.headers.get('link') ?? '');
    return found.length === 0 && more ? undefined : found;
  }, undefined);
  if (memory !== undefined) {
    if (memory.size >= TRAILER_MEMORY_MAX) memory.delete(memory.keys().next().value as string);
    memory.set(key, { sha: head, lines });
  }
  return lines;
}


export interface MergeState {
  /** GitHub's decision on the reviews: absent when the branch does not require a review. */
  reviewDecision: string | null;
  mergeStateStatus: string;
  autoMerge: boolean;
  /** The head commit the answer is about. */
  headSha: string;
  /** Each check or status that has reported on the head commit, by name: is it required for this PR. */
  required: Map<string, boolean>;
  /** Every reported check was read (not cut off by paging). */
  complete: boolean;
  /** No check has reported on the head commit: GitHub gives no rollup (not "the rules are not known"). */
  noChecks: boolean;
}

const MAX_CHECK_PAGES = 5;

type RollupNodes = { __typename: string; name?: string | undefined; context?: string | undefined; isRequired: boolean }[];

/** The merge state from the first page of the detail query, with the rest of the checks when the head commit has more than a hundred. */
async function mergeStateOf(
  client: GithubClient, owner: string, name: string, number: number, what: string, log: { warn(msg: string, f?: Record<string, unknown>): void },
  pr: NonNullable<NonNullable<Static<typeof GqlPrDetail>['repository']>['pullRequest']>,
): Promise<MergeState | undefined> {
  if (pr.mergeStateStatus === undefined || pr.commits === undefined) return undefined;
  const commit = pr.commits.nodes[0]?.commit;
  if (commit === undefined) return undefined;
  const required = new Map<string, boolean>();
  const take = (nodes: RollupNodes): void => {
    for (const n of nodes) {
      const key = n.__typename === 'StatusContext' ? n.context : n.name;
      if (key !== undefined) required.set(key, n.isRequired);
    }
  };
  let rollup = commit.statusCheckRollup;
  take(rollup?.contexts.nodes ?? []);
  let more = rollup?.contexts.pageInfo.hasNextPage === true;
  let after = rollup?.contexts.pageInfo.endCursor ?? null;
  for (let page = 1; more && page < MAX_CHECK_PAGES; page++) {
    const data = await client.graphql(PR_MERGE_STATE_QUERY, { owner, name, number, checksAfter: after }, { what });
    const next = parseResponse(GqlMergeState, `the checks of ${what}`, data).repository?.pullRequest?.commits.nodes[0]?.commit;
    if (next === undefined || next.oid !== commit.oid) break;
    rollup = next.statusCheckRollup;
    take(rollup?.contexts.nodes ?? []);
    more = rollup?.contexts.pageInfo.hasNextPage === true;
    after = rollup?.contexts.pageInfo.endCursor ?? null;
  }
  if (more) log.warn('github.checks.truncated', { pages: MAX_CHECK_PAGES });
  return {
    reviewDecision: pr.reviewDecision ?? null, mergeStateStatus: pr.mergeStateStatus, autoMerge: pr.autoMergeRequest !== null && pr.autoMergeRequest !== undefined,
    headSha: commit.oid, required, complete: !more, noChecks: commit.statusCheckRollup === null,
  };
}

/**
 * The requirements REST read, corrected by the platform's own flags. A check GitHub says is required for this PR is, whatever the protection
 * read could see; one it says is not, is not. A required check that has not reported has no flag: only the protection or ruleset names it.
 */
export function withFlags(req: Requirements, merge: MergeState | undefined, head: string): Requirements {
  if (merge === undefined || merge.headSha !== head) return req;
  const checks = new Set([...req.checks].filter((n) => merge.required.get(n) !== false));
  for (const [n, isRequired] of merge.required) if (isRequired) checks.add(n);
  return { ...req, checks };
}

export async function readPullRequest(client: GithubClient, host: string, prKey: PrKey, log: { warn(msg: string, f?: Record<string, unknown>): void }, trailerMemory?: TrailerMemory): Promise<PullRequestDetail> {
  const ref = parsePrKey(host, prKey);
  if (ref === undefined) throw new ConnectorFailure('not-found', `${prKey} is not a pull request of this GitHub source.`);
  const { owner, repo, number } = ref;
  const base = `/repos/${owner}/${repo}`;
  const what = `pull request ${owner}/${repo}#${number}`;

  const pull = parseResponse(PullResponse, what, await (await client.get(`${base}/pulls/${number}`, { what })).json());
  const head = pull.head.sha;
  const [reviews, files, issueComments, runs, statuses, restRequirements, graph, commitTrailers] = await Promise.all([
    all(client, `${base}/pulls/${number}/reviews`, ReviewList, `the reviews of ${what}`),
    all(client, `${base}/pulls/${number}/files`, FileList, `the files of ${what}`),
    all(client, `${base}/issues/${number}/comments`, IssueCommentList, `the comments of ${what}`),
    checkRuns(client, base, head, what),
    optional(() => commitStatuses(client, base, head, what), []),
    readRequirements(client, owner, repo, pull.base.ref),
    readGraph(client, owner, repo, number, what, log),
    readTrailers(client, base, number, head, what, trailerMemory),
  ]);
  const requirements = withFlags(restRequirements, graph.merge, head);

  const votes = mapVotes(reviews, head);
  const checks = mapChecks(runs, statuses, requirements.checks, head);
  const threads: Thread[] = [...graph.threads, ...issueComments.map((c): Thread => {
    const edited = at(c.updated_at);
    const created = must(c.created_at, what);
    return {
      platformId: c.node_id, kind: 'issue', resolved: false, outdated: false,
      comments: [{ platformId: c.node_id, author: account(c.user), body: c.body, createdAt: created, ...(edited !== undefined && edited > created ? { editedAt: edited } : {}) }],
    };
  })];

  const merged = pull.merged === true || (pull.merged_at ?? null) !== null;
  const closedAt = at(pull.closed_at);
  const mergedAt = at(pull.merged_at);
  const reviewers: Reviewer[] = [
    ...(pull.requested_reviewers ?? []).map((u): Reviewer => ({ reviewerRef: u.node_id, kind: 'account', login: u.login, required: false })),
    ...(pull.requested_teams ?? []).map((t): Reviewer => ({ reviewerRef: t.node_id, kind: 'team', login: `${owner}/${t.slug}`, required: false })),
  ];

  return {
    prKey,
    platformId: pull.node_id,
    repo: `${owner}/${repo}`,
    number,
    state: merged ? 'merged' : pull.state === 'closed' ? 'closed' : 'open',
    draft: pull.draft === true,
    title: pull.title,
    body: pull.body ?? '',
    author: account(pull.user),
    baseRef: pull.base.ref,
    headRef: pull.head.ref,
    headSha: head,
    createdAt: must(pull.created_at, what),
    updatedAt: must(pull.updated_at, what),
    ...(closedAt === undefined ? {} : { closedAt }),
    ...(mergedAt === undefined ? {} : { mergedAt }),
    mergeable: pull.mergeable === true ? 'mergeable' : pull.mergeable === false ? 'conflicting' : 'unknown',
    labels: pull.labels.map((l) => l.name),
    ...(pull.assignees === undefined ? {} : { assignees: pull.assignees.map(account) }),
    reviewers,
    threads,
    votes,
    checks,
    policies: mapPolicies(requirements, checks, votes, threads),
    mergeRules: mergeRulesOf(requirements, graph.merge, head),
    revisions: mapRevisions(head, must(pull.created_at, what), graph.forcePushes),
    files: files.map((f): ChangedPath => ({
      path: f.filename, ...(f.previous_filename === undefined ? {} : { oldPath: f.previous_filename }), status: fileStatus(f.status),
      additions: f.additions, deletions: f.deletions, revisionId: head,
    })),
    workItems: graph.issues,
    ...(commitTrailers === undefined ? {} : { commitTrailers }),
  };
}

const fileStatus = (s: string): ChangedPath['status'] => (s === 'added' || s === 'removed' || s === 'renamed' || s === 'copied' ? s : 'modified');

type Run = { name: string; status: string; conclusion: string | null; html_url?: string | null | undefined; details_url?: string | null | undefined; started_at?: string | null | undefined; completed_at?: string | null | undefined };

async function checkRuns(client: GithubClient, base: string, sha: string, what: string): Promise<Run[]> {
  const out: Run[] = [];
  for await (const page of client.pages(`${base}/commits/${encodeURIComponent(sha)}/check-runs?per_page=${PER_PAGE}`, { what: `the check runs of ${what}` })) {
    out.push(...parseResponse(CheckRunsPage, `the check runs of ${what}`, page).check_runs);
  }
  return out;
}

async function commitStatuses(client: GithubClient, base: string, sha: string, what: string): Promise<{ context: string; state: string; target_url?: string | null | undefined; created_at: string }[]> {
  const out: { context: string; state: string; target_url?: string | null | undefined; created_at: string }[] = [];
  for await (const page of client.pages(`${base}/commits/${encodeURIComponent(sha)}/status?per_page=${PER_PAGE}`, { what: `the commit statuses of ${what}` })) {
    out.push(...parseResponse(StatusPage, `the commit statuses of ${what}`, page).statuses);
  }
  return out;
}

function mapChecks(runs: readonly Run[], statuses: readonly { context: string; state: string; target_url?: string | null | undefined; created_at: string }[], required: ReadonlySet<string>, head: string): Check[] {
  const byName = new Map<string, Check & { at: number }>();
  const put = (c: Check & { at: number }): void => {
    const held = byName.get(c.name);
    if (held === undefined || c.at >= held.at) byName.set(c.name, c);
  };
  for (const r of runs) {
    const started = at(r.started_at);
    const completed = at(r.completed_at);
    const url = r.html_url ?? r.details_url ?? undefined;
    put({
      name: r.name, state: checkState(r.status, r.conclusion), required: required.has(r.name), revisionId: head,
      ...(url === undefined || url === null ? {} : { url }), ...(started === undefined ? {} : { startedAt: started }), ...(completed === undefined ? {} : { completedAt: completed }),
      at: completed ?? started ?? 0,
    });
  }
  // A commit status is a check too; a run of the same name wins (the newer API).
  for (const s of statuses) {
    if (runs.some((r) => r.name === s.context)) continue;
    const created = at(s.created_at);
    put({
      name: s.context, state: statusState(s.state), required: required.has(s.context), revisionId: head,
      ...(s.target_url === undefined || s.target_url === null ? {} : { url: s.target_url }), ...(created === undefined ? {} : { startedAt: created, completedAt: created }),
      at: created ?? 0,
    });
  }
  return [...byName.values()].map((c): Check => ({ name: c.name, state: c.state, required: c.required, revisionId: c.revisionId, ...(c.url === undefined ? {} : { url: c.url }), ...(c.startedAt === undefined ? {} : { startedAt: c.startedAt }), ...(c.completedAt === undefined ? {} : { completedAt: c.completedAt }) }));
}

/** The vote each reviewer stands on: a later approval or change request replaces an earlier one; a plain comment never takes an approval away. */
function mapVotes(reviews: readonly { user: { login: string; node_id: string; type: string } | null; state: string; submitted_at?: string | null | undefined; commit_id?: string | null | undefined }[], head: string): Vote[] {
  const latest = new Map<string, { vote: Vote; decisive: boolean }>();
  const sorted = reviews.filter((r) => r.user !== null && r.state in VOTES).sort((a, b) => (at(a.submitted_at) ?? 0) - (at(b.submitted_at) ?? 0));
  for (const r of sorted) {
    const user = r.user as { login: string; node_id: string };
    const value = VOTES[r.state] as VoteValue;
    const decisive = value !== 'commented';
    const held = latest.get(user.node_id);
    if (held?.decisive === true && !decisive) continue;
    const revisionId = r.commit_id ?? undefined;
    latest.set(user.node_id, {
      decisive,
      vote: { reviewerRef: user.node_id, value, platformValue: r.state, votedAt: at(r.submitted_at) ?? 0, ...(revisionId === undefined ? {} : { revisionId }), stale: revisionId !== undefined && revisionId !== head },
    });
  }
  return [...latest.values()].map((x) => x.vote);
}

function mapPolicies(req: Requirements, checks: readonly Check[], votes: readonly Vote[], threads: readonly Thread[]): PolicyRequirement[] {
  const out: PolicyRequirement[] = [];
  if (req.checks.size > 0) {
    const named = [...req.checks].map((n) => checks.find((c) => c.name === n));
    const state = named.some((c) => c?.state === 'failure') ? 'failing' : named.every((c) => c !== undefined && (c.state === 'success' || c.state === 'neutral' || c.state === 'skipped')) ? 'satisfied' : 'pending';
    out.push({ name: 'Required status checks', kind: 'build', state, blocking: true });
  }
  if (req.approvals > 0) {
    const approved = votes.filter((v) => v.value === 'approved').length;
    const state = approved >= req.approvals ? 'satisfied' : votes.some((v) => v.value === 'changes-requested') ? 'failing' : 'pending';
    out.push({
      name: `${req.approvals} approving review${req.approvals === 1 ? '' : 's'}`, kind: 'min-reviewers', state, blocking: true,
      approvalsRequired: req.approvals, ...(req.codeOwners ? { codeOwnerReview: true } : {}),
    });
  }
  if (req.threadResolution) {
    const open = threads.some((t) => t.kind === 'review' && !t.resolved);
    out.push({ name: 'Conversations resolved', kind: 'comments-resolved', state: open ? 'pending' : 'satisfied', blocking: true });
  }
  return out;
}

/**
 * Every head GitHub names for the branch: each force push, then the current head. GitHub lists no push times, so a head no
 * force push names gets the later of the PR's creation and the last force push: a lower bound, never a made-up exact time.
 */
function mapRevisions(head: string, createdAt: number, pushes: readonly { sha: string; at: number }[]): Iteration[] {
  const out: Iteration[] = pushes.map((p) => ({ revisionId: p.sha, kind: 'head-sha', sha: p.sha, pushedAt: p.at, forcePush: true }));
  if (!out.some((r) => r.sha === head)) out.push({ revisionId: head, kind: 'head-sha', sha: head, pushedAt: Math.max(createdAt, ...pushes.map((p) => p.at)), forcePush: false });
  return out;
}

interface Graph { threads: Thread[]; issues: WorkItemLink[]; forcePushes: { sha: string; at: number }[]; merge?: MergeState }

/** The comments of a thread after its first 100, read page by page; a thread that fits in one page costs nothing more. */
async function moreComments(
  client: GithubClient, threadId: string, first: Static<typeof GqlThread>['comments'], what: string, log: { warn(msg: string, f?: Record<string, unknown>): void },
): Promise<Static<typeof GqlThread>['comments']['nodes']> {
  const out: Static<typeof GqlThread>['comments']['nodes'] = [];
  let page = first.pageInfo;
  for (let i = 0; page?.hasNextPage === true && i < MAX_COMMENT_PAGES; i++) {
    const data = await client.graphql(THREAD_COMMENTS_QUERY, { id: threadId, after: page.endCursor }, { what });
    const comments = parseResponse(GqlThreadComments, `a long thread of ${what}`, data).node?.comments;
    if (comments === undefined) break;
    out.push(...comments.nodes);
    page = comments.pageInfo;
  }
  if (page?.hasNextPage === true) log.warn('github.thread.truncated', { thread: threadId, shown: first.nodes.length + out.length, total: first.totalCount });
  return out;
}

async function readGraph(client: GithubClient, owner: string, name: string, number: number, what: string, log: { warn(msg: string, f?: Record<string, unknown>): void }): Promise<Graph> {
  const out: Graph = { threads: [], issues: [], forcePushes: [] };
  let after: string | null = null;
  let withState = true;
  for (let page = 0; page < MAX_THREAD_PAGES; page++) {
    let data: Record<string, unknown>;
    try {
      data = await client.graphql(withState ? PR_DETAIL_QUERY : PR_DETAIL_QUERY_BASIC, { owner, name, number, after, ...(withState ? { withState: page === 0 } : {}) }, { what });
    } catch (e) {
      // A server that does not know the merge state's fields refuses the whole query: ask again without them, and let the REST reads say what they can.
      if (withState && page === 0 && e instanceof ConnectorFailure && e.code === 'unsupported') {
        log.warn('github.mergestate.unavailable', { code: e.code });
        withState = false;
        page--;
        continue;
      }
      throw e;
    }
    const pr = parseResponse(GqlPrDetail, `the threads of ${what}`, data).repository?.pullRequest;
    if (pr === null || pr === undefined) throw new ConnectorFailure('not-found', `${what} was not found. It may have been deleted, renamed or moved.`);
    for (const t of pr.reviewThreads.nodes) {
      const rest = await moreComments(client, t.id, t.comments, what, log);
      t.comments.nodes.push(...rest);
      const side = t.diffSide === 'LEFT' ? 'base' : t.diffSide === 'RIGHT' ? 'head' : undefined;
      const line = t.line ?? t.originalLine ?? undefined;
      const revision = t.comments.nodes[0]?.originalCommit?.oid;
      const resolvedBy = t.isResolved && t.resolvedBy !== undefined && t.resolvedBy !== null ? gqlAccount(t.resolvedBy) : undefined;
      out.threads.push({
        platformId: t.id, kind: 'review',
        ...(t.path === null ? {} : { path: t.path }), ...(line === undefined ? {} : { line }), ...(side === undefined ? {} : { side }), ...(revision === undefined ? {} : { revisionId: revision }),
        resolved: t.isResolved, ...(resolvedBy === undefined ? {} : { resolvedBy }), outdated: t.isOutdated,
        comments: t.comments.nodes.map((c) => {
          const edited = at(c.lastEditedAt);
          return {
            platformId: c.id, author: gqlAccount(c.author), body: c.body, createdAt: must(c.createdAt, what),
            ...(edited === undefined ? {} : { editedAt: edited }), ...(c.replyTo?.id === undefined ? {} : { inReplyTo: c.replyTo.id }),
          };
        }),
      });
    }
    if (page === 0) {
      const merge = withState ? await mergeStateOf(client, owner, name, number, what, log, pr) : undefined;
      if (merge !== undefined) out.merge = merge;
      out.issues = pr.closingIssuesReferences.nodes.map((i): WorkItemLink => ({
        ref: `${i.repository.nameWithOwner}#${i.number}`, title: i.title, state: i.state.toLowerCase(), type: 'issue', tags: (i.labels?.nodes ?? []).map((l) => l.name), ...(i.url === undefined ? {} : { url: i.url }),
      }));
      for (const n of pr.timelineItems.nodes) {
        const when = at(n.createdAt);
        if (n.__typename === 'HeadRefForcePushedEvent' && when !== undefined && n.afterCommit?.oid !== undefined) out.forcePushes.push({ sha: n.afterCommit.oid, at: when });
      }
    }
    if (!pr.reviewThreads.pageInfo.hasNextPage) return out;
    after = pr.reviewThreads.pageInfo.endCursor;
  }
  log.warn('github.threads.truncated', { pages: MAX_THREAD_PAGES });
  return out;
}
