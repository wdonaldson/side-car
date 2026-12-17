// The queue's real read port (F02 T020, plan D5a): rows from the PR cache that sync keeps, for the person signed in on each
// source. It reads only what F01 holds. Whatever F04 (risk), F07 (replies, new commits) and F14 (team p75) will supply is
// marked unknown, never guessed, never zero and never a good state; the scorer and the views leave an unknown out and say so.
// Nothing here writes, and nothing from a PR (a title, a comment) is logged.

import type { CachedPullRequest, Principal, PrKey, PullRequestDetail, SourceRow, SourceStore, Vote } from '@prdash/contracts';
import type { QueueAuthor, QueueItem } from '@prdash/shared';
import { currentFiles } from '../../facts/index.js';
import { activeMsBetween, type Window } from '../../settings/index.js';
import { mentions, type IdentityReader, type SourceIdentityView, type VisiblePrs } from '../../sync/index.js';
import type { QueueReadPort, QueueRecord } from '../domain/queue.js';
import type { ReviewFacts } from '../domain/views.js';
import { withHeldTo } from '../domain/p75.js';

const HOUR = 3_600_000;
/** What the search index may match from a PR's comments: a bounded amount, never sent to a client. */
const SEARCH_TEXT_MAX = 4000;

export interface CacheQueueDeps {
  /** The cache as everything else reads it: a repo the user excluded is not there. */
  prs: Pick<VisiblePrs, 'list' | 'get'>;
  sources: Pick<SourceStore, 'list'>;
  /** Who the user is on each source, and the teams and groups they are in. */
  identities: IdentityReader;
  /** The size budget in force for a repo scope (the resolved `ranking.sizeBudget`). */
  sizeBudgetFor(who: Principal, scopeKey: string): Promise<number>;
  /** The Global default p75 in working hours (AC-F02-2.4); there is no per-team p75 until F14. */
  defaultP75Hours(who: Principal): Promise<number>;
  /** The active-hours window a wait is counted in: waits and p75 are working hours (AC-F00-9.5). */
  workingWindow(who: Principal): Promise<Window>;
  now: () => number;
}

type Me = SourceIdentityView;

const orgOf = (repo: string): string => repo.split('/')[0] ?? repo;

/** Where the PR is on the platform, from the source's address and the repo's name. */
export function prUrl(source: Pick<SourceRow, 'platform' | 'baseUrl'>, repo: string, number: number): string {
  const base = source.baseUrl.replace(/\/+$/, '');
  if (source.platform === 'github') return `${base}/${repo}/pull/${number}`;
  const [project, name] = repo.split('/');
  return `${base}/${encodeURIComponent(project ?? repo)}/_git/${encodeURIComponent(name ?? repo)}/pullrequest/${number}`;
}

function authorOf(detail: PullRequestDetail): QueueAuthor {
  const { author } = detail;
  const name = author.displayName ?? author.login;
  // The platform says a bot or service account wrote it; who directs it is F04's to know.
  return author.kind === 'person' ? { kind: 'human', name } : { kind: 'agent', agent: name, ownerUnknown: true };
}

function checksOf(detail: PullRequestDetail): QueueItem['checks'] {
  const latest = detail.revisions.reduce<(typeof detail.revisions)[number] | undefined>((a, r) => (a === undefined || r.pushedAt >= a.pushedAt ? r : a), undefined)?.revisionId;
  const onHead = detail.checks.filter((c) => latest === undefined || c.revisionId === latest);
  const required = onHead.filter((c) => c.required);
  const set = required.length > 0 ? required : onHead;
  if (set.length === 0) return 'none';
  if (set.some((c) => c.state === 'failure')) return 'fail';
  if (set.some((c) => c.state === 'pending')) return 'running';
  return 'pass';
}

/** Distinct reviewers whose latest vote still stands as an approval. */
function approvalsOf(votes: readonly Vote[]): number {
  const latest = new Map<string, Vote>();
  for (const v of votes) {
    const had = latest.get(v.reviewerRef);
    if (had === undefined || v.votedAt >= had.votedAt) latest.set(v.reviewerRef, v);
  }
  return [...latest.values()].filter((v) => v.value === 'approved' && !v.stale).length;
}

function factsOf(detail: PullRequestDetail, me: Me | undefined): ReviewFacts {
  const lastPushAt = detail.revisions.reduce((t, r) => Math.max(t, r.pushedAt), 0) || detail.updatedAt;
  if (me === undefined) return { requestedMe: false, requestedTeam: false, lastPushAt, mentionsMe: false, authoredByMe: false };
  const account = { platformUserId: me.identity.platformUserId, login: me.identity.login };
  const mine = (ref: { platformUserId: string; login: string }): boolean => ref.platformUserId === account.platformUserId || ref.login.toLowerCase() === account.login.toLowerCase();
  const myRequest = detail.reviewers.find((r) => r.kind === 'account' && (r.reviewerRef === account.platformUserId || r.login.toLowerCase() === account.login.toLowerCase()));
  const myGroups = new Set(me.groups.flatMap((g) => [g.groupRef, g.name.toLowerCase()]));
  const requestedTeam = detail.reviewers.some((r) => r.kind !== 'account' && (myGroups.has(r.reviewerRef) || myGroups.has(r.login.toLowerCase())));
  // My latest response: a vote that says something (a bare "waiting" or "none" does not), or a comment I wrote.
  const votes = detail.votes.filter((v) => v.reviewerRef === account.platformUserId && v.value !== 'none' && v.value !== 'waiting').map((v) => v.votedAt);
  const comments = detail.threads.flatMap((t) => t.comments).filter((c) => mine(c.author));
  const myLastResponseAt = [...votes, ...comments.map((c) => c.createdAt)].reduce<number | undefined>((a, t) => (a === undefined || t > a ? t : a), undefined);
  const answeredAt = myLastResponseAt ?? 0;
  const mentionsMe = detail.threads.some((t) => t.comments.some((c) => !mine(c.author) && c.createdAt > answeredAt && mentions(c.body, account)));
  return {
    requestedMe: myRequest !== undefined,
    requestedTeam,
    lastPushAt,
    ...(myRequest?.requestedAt === undefined ? {} : { reRequestedAt: myRequest.requestedAt }),
    ...(myLastResponseAt === undefined ? {} : { myLastResponseAt }),
    mentionsMe,
    authoredByMe: mine(detail.author),
  };
}

export function createCacheQueuePort(deps: CacheQueueDeps): QueueReadPort {
  return {
    async list(who) {
      const [listed, sources, identities, defaultP75, window] = await Promise.all([deps.prs.list({ state: 'open' }), deps.sources.list(who.id), deps.identities.read(who.id), deps.defaultP75Hours(who), deps.workingWindow(who)]);
      const sourceById = new Map(sources.map((s) => [s.id, s]));
      const meBySource = new Map(identities.map((i) => [i.source.id, i]));
      const budgets = new Map<string, number>();
      const budgetOf = async (scopeKey: string): Promise<number> => {
        const had = budgets.get(scopeKey);
        if (had !== undefined) return had;
        const value = await deps.sizeBudgetFor(who, scopeKey);
        budgets.set(scopeKey, value);
        return value;
      };
      const now = deps.now();
      const out: QueueRecord[] = [];
      for (const row of listed) {
        const source = sourceById.get(row.sourceId);
        if (source === undefined) continue;
        const cached: CachedPullRequest | undefined = await deps.prs.get(row.prKey as PrKey);
        if (cached === undefined) continue;
        const { detail } = cached;
        if (detail.title.trim() === '') continue;
        const facts = factsOf(detail, meBySource.get(row.sourceId));
        const files = currentFiles(detail);
        const waitSince = facts.reRequestedAt ?? detail.createdAt;
        const comments = detail.threads.flatMap((t) => t.comments.map((c) => c.body)).join('\n').slice(0, SEARCH_TEXT_MAX);
        const workItem = detail.workItems[0]?.ref;
        out.push({
          prKey: detail.prKey,
          source: source.platform,
          org: orgOf(detail.repo),
          repo: detail.repo,
          number: detail.number,
          title: detail.title,
          url: prUrl(source, detail.repo, detail.number),
          author: authorOf(detail),
          waitHours: activeMsBetween(waitSince, now, window) / HOUR,
          ...withHeldTo(undefined, defaultP75),
          size: { added: files.reduce((n, f) => n + f.additions, 0), deleted: files.reduce((n, f) => n + f.deletions, 0), files: files.length, budget: await budgetOf(row.scopeKey) },
          risk: 'unknown',
          riskFrom: 'not assessed yet',
          ai: { state: 'not-run' },
          checks: checksOf(detail),
          approvals: { have: approvalsOf(detail.votes), need: 'unknown' },
          openThreads: detail.threads.filter((t) => !t.resolved).length,
          conflict: detail.mergeable === 'conflicting' ? true : detail.mergeable === 'mergeable' ? false : 'unknown',
          newCommits: 'unknown',
          repliesWaiting: 'unknown',
          ...(workItem === undefined ? {} : { workItem }),
          ...(detail.draft ? { draft: true } : {}),
          // Scored by the queue with the weights in force (`createQueue`), not here.
          score: 0,
          factors: [],
          facts,
          ...(comments === '' ? {} : { searchText: comments }),
        });
      }
      return out;
    },
  };
}
