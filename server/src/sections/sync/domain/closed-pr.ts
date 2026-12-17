import type { ClosedPrRow, FinalState, PrSnapshot, PullRequestDetail, SourceRow, VoteValue } from '@prdash/contracts';

// F02 T025: what sync keeps when a cached PR closes (AC-F02-7.3). The row is made from the detail the poll fetched for the closing
// change, so the final state is read once; History never polls. The AI state and findings are the agent runner's to freeze into the
// snapshot (they are written as "not run" here); what the user said and voted is read from the detail.

/** `org/repo` on GitHub, `project/repo` on Azure DevOps: the last two parts of the scope in the PR's key. */
function repoOf(prKey: string): { repo: string; parts: string[] } {
  const scope = prKey.replace(/^[a-z]+:/, '').replace(/[#!]\d+$/, '');
  const parts = scope.split('/').slice(1);
  return { repo: parts.slice(-2).join('/'), parts };
}

/** The PR's page on the platform, from the source's own address and the PR's key. */
export function webUrlOf(source: Pick<SourceRow, 'platform' | 'baseUrl'>, prKey: string, number: number): string {
  const origin = new URL(source.baseUrl).origin;
  const { parts } = repoOf(prKey);
  if (source.platform === 'github') return `${origin}/${parts.map(encodeURIComponent).join('/')}/pull/${number}`;
  // Azure DevOps: <address of the organisation or collection>/<project>/_git/<repo>/pullrequest/<n>.
  const repo = parts.at(-1) ?? '';
  const project = parts.at(-2) ?? '';
  const root = source.baseUrl.replace(/\/+$/, '');
  return `${root}/${encodeURIComponent(project)}/_git/${encodeURIComponent(repo)}/pullrequest/${number}`;
}

const VOTES: Partial<Record<VoteValue, PrSnapshot['votes'][number]['vote']>> = { approved: 'approved', 'changes-requested': 'requested-changes', commented: 'commented', rejected: 'rejected' };

function finalStateOf(platform: SourceRow['platform'], detail: PullRequestDetail): FinalState {
  const merged = detail.state === 'merged';
  if (platform === 'ado') return merged ? 'completed' : 'abandoned';
  return merged ? 'merged' : 'closed';
}

export function closedPrRowOf(input: { source: Pick<SourceRow, 'ownerId' | 'platform' | 'baseUrl'>; detail: PullRequestDetail; me: readonly string[]; now: number }): ClosedPrRow {
  const { source, detail, me } = input;
  const mine = new Set(me);
  const comments = detail.threads.flatMap((t) => t.comments
    .filter((c) => mine.has(c.author.platformUserId))
    .map((c) => ({ id: c.platformId, at: c.createdAt, ...(t.path === undefined ? {} : { path: t.path }), ...(t.line === undefined ? {} : { line: t.line }), body: c.body })));
  const votes = detail.votes.flatMap((v) => (mine.has(v.reviewerRef) && VOTES[v.value] !== undefined ? [{ at: v.votedAt, vote: VOTES[v.value] as PrSnapshot['votes'][number]['vote'] }] : []));
  return {
    ownerId: source.ownerId,
    prKey: detail.prKey,
    platform: source.platform,
    repo: repoOf(detail.prKey).repo,
    number: detail.number,
    title: detail.title,
    author: detail.author.login,
    finalState: finalStateOf(source.platform, detail),
    closedAt: detail.mergedAt ?? detail.closedAt ?? detail.updatedAt,
    url: webUrlOf(source, detail.prKey, detail.number),
    fetchedAt: input.now,
    snapshot: { comments, votes, ai: { state: 'not-run' }, findings: [] },
  };
}
