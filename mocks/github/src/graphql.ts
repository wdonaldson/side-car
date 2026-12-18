import { checkQuery } from './graphql-schema.js';
import type { World, WorldPr, WorldRepo, WorldRequirements } from './world.js';

/**
 * The GraphQL the mock answers: one PR's `repository { pullRequest { ... } }` with whichever of these the query names,
 * `reviewThreads` (paged with `first` and `after`; a thread's `comments` come at most 100 at a time, as GitHub gives them),
 * `closingIssuesReferences`, `timelineItems` (force pushes of the head branch), the merge state (`reviewDecision`, `mergeStateStatus`,
 * `mergeable`, `autoMergeRequest`, `headRefOid`, and the head commit's `statusCheckRollup` with each check's `isRequired`, worked out from the
 * branch protection and rulesets on the PR's base branch whether or not the token may read them over REST), plus `rateLimit`, and the mutations
 * `resolveReviewThread`, `unresolveReviewThread`, `markPullRequestReadyForReview` and `convertPullRequestToDraft` (the PR's node id,
 * `PR_<id>`, as its REST `node_id`; the PR's `draft` flips and its `updated_at` moves, as on GitHub). One thread's further
 * comments are read with `node(id:)` on a `PullRequestReviewThread` and `comments(first:, after:)`. Any other operation is a loud 501 naming it, so a connector that needs more fails a test
 * instead of silently getting nothing.
 */

export interface GraphqlResult { status: number; body: unknown }

const OPERATION = /\b(?:query|mutation|subscription)\s+([A-Za-z_]\w*)/;
const encode = (i: number): string => Buffer.from(`cursor:${i}`).toString('base64');
const decode = (c: unknown): number => {
  const m = typeof c === 'string' ? /^cursor:(\d+)$/.exec(Buffer.from(c, 'base64').toString('utf8')) : null;
  return m?.[1] === undefined ? -1 : Number(m[1]);
};

const COMMENT_PAGE = 100;

const MERGE_STATE = /\b(reviewDecision|mergeStateStatus|mergeable|autoMergeRequest|headRefOid|commits)\b/;

/** What the repo's classic protection and rulesets together require of a PR into this base branch. */
function rulesFor(repo: WorldRepo, pr: WorldPr): WorldRequirements {
  const sets = [...(repo.protection === null ? [] : [repo.protection]), ...repo.rulesets].filter((r) => r.branch === pr.baseRef);
  return {
    requiredChecks: [...new Set(sets.flatMap((r) => r.requiredChecks))],
    requiredApprovals: Math.max(0, ...sets.map((r) => r.requiredApprovals)),
    threadResolution: sets.some((r) => r.threadResolution),
    codeOwnerReview: sets.some((r) => r.codeOwnerReview),
    dismissStale: sets.some((r) => r.dismissStale),
    upToDate: sets.some((r) => r.upToDate),
  };
}

interface Context { type: 'CheckRun' | 'StatusContext'; name: string; id: number; status: string; conclusion: string | null; state: string }

/** The checks and commit statuses on the head commit, the latest run of each name. */
function contextsOf(pr: WorldPr): Context[] {
  const byName = new Map<string, Context>();
  for (const c of [...pr.checks].sort((a, b) => a.id - b.id)) {
    byName.set(c.name, { type: 'CheckRun', name: c.name, id: c.id, status: c.status.toUpperCase(), conclusion: c.conclusion === null ? null : c.conclusion.toUpperCase(), state: '' });
  }
  for (const s of [...pr.statuses].sort((a, b) => a.id - b.id)) {
    byName.set(s.context, { type: 'StatusContext', name: s.context, id: s.id, status: '', conclusion: null, state: s.state.toUpperCase() });
  }
  return [...byName.values()];
}

const passed = (c: Context): boolean => (c.type === 'StatusContext' ? c.state === 'SUCCESS' : c.status === 'COMPLETED' && ['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(c.conclusion ?? ''));
const failed = (c: Context): boolean => (c.type === 'StatusContext' ? c.state === 'FAILURE' || c.state === 'ERROR' : c.status === 'COMPLETED' && !passed(c));

/** Each reviewer's standing vote: their latest approval or change request; a dismissal or a comment leaves none (a comment keeps the earlier one). */
function standingVotes(pr: WorldPr, dismissStale: boolean): Map<string, string> {
  const votes = new Map<string, string>();
  for (const r of [...pr.reviews].sort((a, b) => a.submittedAt.localeCompare(b.submittedAt) || a.id - b.id)) {
    if (r.state === 'DISMISSED') votes.delete(r.user);
    else if (r.state === 'APPROVED' || r.state === 'CHANGES_REQUESTED') {
      if (r.state === 'APPROVED' && dismissStale && r.commitSha !== null && r.commitSha !== pr.headSha) votes.delete(r.user);
      else votes.set(r.user, r.state);
    }
  }
  return votes;
}

function reviewDecisionOf(pr: WorldPr, rules: WorldRequirements): string | null {
  if (rules.requiredApprovals === 0) return null;
  const votes = [...standingVotes(pr, rules.dismissStale).values()];
  if (votes.includes('CHANGES_REQUESTED')) return 'CHANGES_REQUESTED';
  return votes.filter((v) => v === 'APPROVED').length >= rules.requiredApprovals ? 'APPROVED' : 'REVIEW_REQUIRED';
}

function mergeStateOf(pr: WorldPr, rules: WorldRequirements, decision: string | null, contexts: Context[]): string {
  if (pr.draft) return 'DRAFT';
  if (pr.mergeable === null) return 'UNKNOWN';
  if (!pr.mergeable) return 'DIRTY';
  const byName = new Map(contexts.map((c) => [c.name, c]));
  if (rules.requiredChecks.some((n) => !passed(byName.get(n) ?? ({ type: 'CheckRun', name: n, id: 0, status: '', conclusion: null, state: '' } as Context)))) return 'BLOCKED';
  if (rules.requiredApprovals > 0 && decision !== 'APPROVED') return 'BLOCKED';
  if (rules.threadResolution && pr.reviewComments.some((c) => c.replyTo === undefined && !c.resolved)) return 'BLOCKED';
  // A branch that is behind and must be up to date cannot merge as it is: GitHub says BEHIND once nothing else blocks it (an unmet requirement says BLOCKED first).
  if (rules.upToDate && pr.behind) return 'BEHIND';
  return contexts.some(failed) ? 'UNSTABLE' : 'CLEAN';
}

function rollupOf(pr: WorldPr, rules: WorldRequirements, first: number, after: unknown): Record<string, unknown> | null {
  const all = contextsOf(pr);
  if (all.length === 0) return null;
  const start = decode(after) + 1;
  const page = all.slice(start, start + first);
  const end = start + page.length;
  const state = all.some(failed) ? 'FAILURE' : all.every(passed) ? 'SUCCESS' : 'PENDING';
  return {
    id: `SCR_${pr.id}`,
    state,
    contexts: {
      totalCount: all.length,
      pageInfo: { hasNextPage: end < all.length, endCursor: encode(Math.max(end - 1, 0)) },
      nodes: page.map((c) => {
        const isRequired = rules.requiredChecks.includes(c.name);
        return c.type === 'CheckRun'
          ? { __typename: 'CheckRun', id: `CR_${c.id}`, name: c.name, status: c.status, conclusion: c.conclusion, isRequired }
          : { __typename: 'StatusContext', id: `SC_${c.id}`, context: c.name, state: c.state, isRequired };
      }),
    },
  };
}

interface Thread { root: WorldPr['reviewComments'][number]; comments: WorldPr['reviewComments'] }

/** A comment's author as the GraphQL `Actor` the connector reads: its type, login and node id (the same id REST gives). */
function actor(world: World, login: string): Record<string, unknown> {
  const u = world.users.get(login);
  return { __typename: u?.type ?? 'User', login, id: `U_${u?.id ?? 0}` };
}

type ReviewComment = WorldPr['reviewComments'][number];

function commentNode(world: World, pr: WorldPr, c: ReviewComment): Record<string, unknown> {
  return {
    id: `PRRC_${c.id}`,
    databaseId: c.id,
    author: actor(world, c.user),
    body: c.body,
    createdAt: c.createdAt,
    lastEditedAt: null,
    originalCommit: { oid: pr.headSha },
    path: c.path,
    line: c.line,
    replyTo: c.replyTo === undefined ? null : { id: `PRRC_${c.replyTo}`, databaseId: c.replyTo },
  };
}

/** A page of a thread's comments, `first` at most 100, after the cursor. */
function commentPage(world: World, pr: WorldPr, comments: readonly ReviewComment[], first: number, after: unknown): Record<string, unknown> {
  const start = decode(after) + 1;
  const page = comments.slice(start, start + Math.min(first, COMMENT_PAGE));
  const end = start + page.length;
  return { totalCount: comments.length, pageInfo: { hasNextPage: end < comments.length, endCursor: encode(Math.max(end - 1, 0)) }, nodes: page.map((c) => commentNode(world, pr, c)) };
}

function threadsOf(pr: WorldPr): Thread[] {
  const byId = new Map(pr.reviewComments.map((c) => [c.id, c]));
  const rootOf = (c: WorldPr['reviewComments'][number]): number => {
    let cur = c;
    for (let next = byId.get(cur.replyTo ?? -1); next; next = byId.get(cur.replyTo ?? -1)) cur = next;
    return cur.id;
  };
  return pr.reviewComments
    .filter((c) => c.replyTo === undefined)
    .map((root) => ({ root, comments: pr.reviewComments.filter((c) => rootOf(c) === root.id) }));
}

/** Is this GraphQL request a mutation? Reads are POSTs too, so the write log needs to tell them apart. */
export const isMutation = (body: unknown): boolean => {
  const query = typeof body === 'object' && body !== null && 'query' in body ? (body as { query: unknown }).query : '';
  return typeof query === 'string' && /^\s*mutation\b/.test(query);
};

const MUTATION = /\b(resolveReviewThread|unresolveReviewThread)\b/;
const DRAFT_MUTATION = /\b(markPullRequestReadyForReview|convertPullRequestToDraft)\b/;

/** `markPullRequestReadyForReview` and `convertPullRequestToDraft`: the input's `pullRequestId` is the PR's node id. */
function setDraft(world: World, query: string, v: Record<string, unknown>, draft: boolean, now: string): GraphqlResult {
  const input = typeof v['input'] === 'object' && v['input'] !== null ? (v['input'] as Record<string, unknown>) : {};
  const given = v['pullRequestId'] ?? input['pullRequestId'] ?? /pullRequestId:\s*"([^"]+)"/.exec(query)?.[1];
  const id = /^PR_(\d+)$/.exec(String(given))?.[1];
  const pr = id === undefined ? undefined : world.repos.flatMap((r) => r.prs).find((p) => p.id === Number(id));
  const field = draft ? 'convertPullRequestToDraft' : 'markPullRequestReadyForReview';
  if (!pr) return { status: 200, body: { data: null, errors: [{ type: 'NOT_FOUND', path: [field], message: `Could not resolve to a node with the global id of '${String(given)}'.` }] } };
  if (pr.state !== 'open') return { status: 200, body: { data: null, errors: [{ type: 'UNPROCESSABLE', path: [field], message: 'Pull request is not open.' }] } };
  if (pr.draft !== draft) {
    pr.draft = draft;
    pr.updatedAt = now;
  }
  return { status: 200, body: { data: { [field]: { pullRequest: { id: `PR_${pr.id}`, isDraft: pr.draft } } } } };
}

/** `resolveReviewThread` and `unresolveReviewThread`: the thread id is `PRRT_<id of its first comment>`. */
function setResolved(world: World, query: string, v: Record<string, unknown>, login: string, resolved: boolean, now: string): GraphqlResult {
  const input = typeof v['input'] === 'object' && v['input'] !== null ? (v['input'] as Record<string, unknown>) : {};
  const given = v['threadId'] ?? input['threadId'] ?? /threadId:\s*"([^"]+)"/.exec(query)?.[1];
  const id = /^PRRT_(\d+)$/.exec(String(given))?.[1];
  const found = id === undefined ? undefined : world.repos.flatMap((r) => r.prs).map((pr) => ({ pr, root: pr.reviewComments.find((c) => c.id === Number(id) && c.replyTo === undefined) })).find((x) => x.root);
  if (!found?.root) {
    return { status: 200, body: { data: null, errors: [{ type: 'NOT_FOUND', path: [resolved ? 'resolveReviewThread' : 'unresolveReviewThread'], message: `Could not resolve to a node with the global id of '${String(given)}'.` }] } };
  }
  found.root.resolved = resolved;
  if (resolved) found.root.resolvedBy = login;
  else delete found.root.resolvedBy;
  found.pr.updatedAt = now;
  const field = resolved ? 'resolveReviewThread' : 'unresolveReviewThread';
  return { status: 200, body: { data: { [field]: { thread: { id: `PRRT_${found.root.id}`, isResolved: resolved } } } } };
}

/** `node(id: $id) { ... on PullRequestReviewThread { comments(first, after) } }`: the rest of one long thread. */
function threadComments(world: World, v: Record<string, unknown>, query: string, now: string): GraphqlResult {
  const id = String(v['id'] ?? '');
  const rootId = /^PRRT_(\d+)$/.exec(id)?.[1];
  const found = rootId === undefined ? undefined : world.repos.flatMap((r) => r.prs).map((pr) => ({ pr, thread: threadsOf(pr).find((t) => t.root.id === Number(rootId)) })).find((x) => x.thread);
  const data: Record<string, unknown> = { node: found === undefined ? null : { comments: commentPage(world, found.pr, found.thread?.comments ?? [], Number(v['first'] ?? COMMENT_PAGE) || COMMENT_PAGE, v['after']) } };
  if (/\brateLimit\b/.test(query)) data['rateLimit'] = { cost: 1, limit: 5000, remaining: 4999, resetAt: new Date(Date.parse(now) + 3_600_000).toISOString() };
  return { status: 200, body: found === undefined ? { data, errors: [{ type: 'NOT_FOUND', path: ['node'], message: `Could not resolve to a node with the global id of '${id}'.` }] } : { data } };
}

/** `now` is the mock clock as `YYYY-MM-DDTHH:MM:SSZ`, for the time a write is stamped with. */
export function handleGraphql(world: World, body: unknown, login = '', now = world.now): GraphqlResult {
  const b = (typeof body === 'object' && body !== null ? body : {}) as { query?: unknown; variables?: Record<string, unknown> };
  const query = typeof b.query === 'string' ? b.query : '';
  const mutation = MUTATION.exec(query)?.[1];

  // github.com validates a query before it runs it, and answers an invalid one with 200 and `errors` and no `data`. So does the mock, against
  // the part of GitHub's schema we use (graphql-schema.ts): a query github.com would refuse is refused here, whatever else it asks for.
  const problems = query === '' ? [] : checkQuery(query);
  if (problems.length > 0) return { status: 200, body: { errors: problems } };

  const drafting = DRAFT_MUTATION.exec(query)?.[1];
  if (isMutation(b) && drafting !== undefined) return setDraft(world, query, b.variables ?? {}, drafting === 'convertPullRequestToDraft', now);

  if (isMutation(b) && mutation !== undefined) return setResolved(world, query, b.variables ?? {}, login, mutation === 'resolveReviewThread', now);

  if (!isMutation(b) && /\bnode\s*\(/.test(query) && /\bcomments\b/.test(query)) return threadComments(world, b.variables ?? {}, query, now);

  if (isMutation(b) || !(/\b(reviewThreads|closingIssuesReferences|timelineItems)\b/.test(query) || MERGE_STATE.test(query))) {
    const name = OPERATION.exec(query)?.[1] ?? 'anonymous';
    return {
      status: 501,
      body: {
        message: `Mock GitHub does not implement GraphQL operation "${name}"`,
        errors: [{ type: 'NOT_IMPLEMENTED', message: `Mock GitHub does not implement GraphQL operation "${name}". Only a pull request's review threads, closing issues and timeline, and the resolveReviewThread, unresolveReviewThread, markPullRequestReadyForReview and convertPullRequestToDraft mutations are served.` }],
      },
    };
  }

  const v = b.variables ?? {};
  const repo: WorldRepo | undefined = world.repo(String(v['owner'] ?? ''), String(v['name'] ?? ''));
  if (!repo) {
    return { status: 200, body: { data: { repository: null }, errors: [{ type: 'NOT_FOUND', path: ['repository'], message: `Could not resolve to a Repository with the name '${String(v['owner'])}/${String(v['name'])}'.` }] } };
  }
  const pr = repo.prs.find((p) => p.number === Number(v['number']));
  if (!pr) {
    return { status: 200, body: { data: { repository: { pullRequest: null } }, errors: [{ type: 'NOT_FOUND', path: ['repository', 'pullRequest'], message: `Could not resolve to a PullRequest with the number of ${String(v['number'])}.` }] } };
  }

  const asked = (name: string): boolean => new RegExp(`\\b${name}\\b`).test(query);
  const out: Record<string, unknown> = {};

  if (asked('reviewThreads')) {
    const all = threadsOf(pr);
    const first = Math.min(Math.max(Number(v['first'] ?? 30) || 30, 1), 100);
    const start = decode(v['after']) + 1;
    const page = all.slice(start, start + first);
    const nodes = page.map((t) => ({
      id: `PRRT_${t.root.id}`,
      isResolved: t.root.resolved,
      isOutdated: t.root.outdated,
      path: t.root.path,
      line: t.root.line,
      originalLine: t.root.line,
      diffSide: 'RIGHT',
      resolvedBy: t.root.resolved ? actor(world, t.root.resolvedBy ?? t.comments.at(-1)?.user ?? t.root.user) : null,
      comments: commentPage(world, pr, t.comments, COMMENT_PAGE, undefined),
    }));
    const end = start + page.length;
    out['reviewThreads'] = { totalCount: all.length, pageInfo: { hasNextPage: end < all.length, endCursor: encode(Math.max(end - 1, 0)) }, nodes };
  }
  if (asked('closingIssuesReferences')) {
    out['closingIssuesReferences'] = {
      nodes: pr.linkedIssues.map((i) => ({
        id: `I_${i.repo}#${i.number}`,
        number: i.number,
        title: i.title,
        state: i.state === 'open' ? 'OPEN' : 'CLOSED',
        url: `https://mock.invalid/${i.repo}/issues/${i.number}`,
        repository: { nameWithOwner: i.repo },
        labels: { nodes: i.labels.map((name) => ({ name })) },
      })),
    };
  }
  if (asked('timelineItems')) {
    out['timelineItems'] = {
      nodes: pr.forcePushes.map((f) => ({ __typename: 'HeadRefForcePushedEvent', createdAt: f.at, afterCommit: { oid: f.sha } })),
    };
  }
  if (MERGE_STATE.test(query)) {
    const rules = rulesFor(repo, pr);
    const decision = reviewDecisionOf(pr, rules);
    if (asked('headRefOid')) out['headRefOid'] = pr.headSha;
    if (asked('reviewDecision')) out['reviewDecision'] = decision;
    if (asked('mergeStateStatus')) out['mergeStateStatus'] = mergeStateOf(pr, rules, decision, contextsOf(pr));
    if (asked('mergeable')) out['mergeable'] = pr.mergeable === null ? 'UNKNOWN' : pr.mergeable ? 'MERGEABLE' : 'CONFLICTING';
    if (asked('autoMergeRequest')) out['autoMergeRequest'] = pr.autoMerge ? { enabledAt: pr.updatedAt, mergeMethod: 'SQUASH' } : null;
    if (asked('commits')) {
      // The page of the rollup is what the query's own `contexts(first:, after:)` asks, literal or by variable, so a client may name its variables as it likes.
      const args = /\bcontexts\(\s*first:\s*(\$?\w+)\s*(?:,\s*after:\s*(\$?\w+))?/.exec(query);
      const arg = (token: string | undefined): unknown => (token === undefined ? undefined : token.startsWith('$') ? v[token.slice(1)] : token);
      const first = Math.min(Math.max(Number(arg(args?.[1]) ?? 100) || 100, 1), 100);
      out['commits'] = { totalCount: pr.commits, pageInfo: { hasNextPage: false, endCursor: encode(0) }, nodes: [{ id: `PRC_${pr.id}`, commit: { id: `C_${pr.headSha}`, oid: pr.headSha, statusCheckRollup: rollupOf(pr, rules, first, arg(args?.[2])) } }] };
    }
  }
  const data: Record<string, unknown> = { repository: { pullRequest: out } };
  // One point per query, as GitHub costs a small one; the numbers are the mock's own allowance.
  if (asked('rateLimit')) data['rateLimit'] = { cost: 1, limit: 5000, remaining: 4999, resetAt: new Date(Date.parse(now) + 3_600_000).toISOString() };
  return { status: 200, body: { data } };
}
