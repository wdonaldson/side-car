import type { ChangedPath, PrKey, PullRequestDetail, Reviewer, Thread, WorkItemLink } from '@prdash/contracts';
import type { Static } from '@sinclair/typebox';
import { ConnectorFailure } from '../../domain/errors.js';
import type { TrailerMemory } from '../../domain/trailers.js';
import type { GithubClient } from './client.js';
import { isName } from './names.js';
import { CheckRunsPage, FileList, GqlPrDetail, GqlThread, GqlThreadComments, IssueCommentList, PullResponse, ReviewList, StatusPage, parseResponse } from './schema.js';
import { PR_DETAIL_QUERY, PR_DETAIL_QUERY_BASIC, THREAD_COMMENTS_QUERY } from './queries.js';
import { account, at, fileStatus, gqlAccount, mapChecks, mapPolicies, mapRevisions, mapVotes, must, type Run } from './pull-request-map.js';
import { PER_PAGE, all, optional } from './reads.js';
import { mergeRulesOf, mergeStateOf, readRequirements, readTrailers, type MergeState, withFlags } from './requirements.js';

/**
 * A pull request's whole state from GitHub (F01 T010): REST for the PR, its reviews, files, comments, check runs, commit
 * statuses and merge requirements; one GraphQL query for review threads (REST has no resolved state), the issues it closes and
 * the force pushes of its head branch. Everything is validated against a schema before it is mapped, and mapped to the
 * neutral model: no GitHub shape leaves these files. The read is here; the queries are in `queries.ts`, the branch rules and merge
 * state in `requirements.ts`, the mapping in `pull-request-map.ts` (F00 T098, so a change to one concern edits one file).
 */
const MAX_THREAD_PAGES = 40;

/** 100 comments a page: 5,000 comments in one thread is far past any review, and the read stops there, says so, and keeps what it has. */
const MAX_COMMENT_PAGES = 50;

/** `gh:<host>/<owner>/<repo>#<n>`, or undefined for a key that is not this host's. */
export function parsePrKey(host: string, key: string): { owner: string; repo: string; number: number } | undefined {
  const m = /^gh:([^/]+)\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)#(\d+)$/.exec(key);
  if (m?.[1] !== host || m[2] === undefined || m[3] === undefined || m[4] === undefined || !isName(m[2]) || !isName(m[3])) return undefined;
  return { owner: m[2], repo: m[3], number: Number(m[4]) };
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

export { PR_DETAIL_QUERY, PR_DETAIL_QUERY_BASIC, PR_MERGE_STATE_QUERY, THREAD_COMMENTS_QUERY } from './queries.js';
export { mergeRulesOf, readRequirements, withFlags, type MergeState, type Requirements } from './requirements.js';
