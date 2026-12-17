// The Full queue's views as data (F02 T010, US3). Each view is a label, a group, a hint and one predicate over a PR the
// queue holds; the count beside a view is the length of the rows that same predicate selects, so the two cannot differ
// (AC-F02-3.1). The predicates are the spec's table "The views". Pure: nothing here reads or writes.

import type { QueueItem, QueueViewId, QueueViewInfo } from '@prdash/shared';
import { QUEUE_VIEW_IDS } from '@prdash/shared';

/**
 * What the read port knows about this reviewer's relation to a PR, beyond what a row shows. It never reaches a client;
 * the predicates below use it. Times are UTC ms.
 */
export interface ReviewFacts {
  /** I am a requested reviewer. */
  requestedMe: boolean;
  /** A team I am in is a requested reviewer. */
  requestedTeam: boolean;
  /** The newest push to the PR. */
  lastPushAt: number;
  /** I was asked again (a re-request, which can follow a push or my own response). */
  reRequestedAt?: number;
  /** My latest review, approval or comment on it. */
  myLastResponseAt?: number;
  /** Someone mentioned me and I have not answered. */
  mentionsMe: boolean;
  /** I wrote the PR. */
  authoredByMe: boolean;
}

/** A PR the queue holds: the row and the facts the views need. */
export type ViewRecord = QueueItem & { facts: ReviewFacts };

/** A PR counts as small enough for the low-risk fast path below this many changed lines (the content check). */
export const FAST_PATH_MAX_LINES = 300;

/** Changed lines; `undefined` when the platform gives none (Azure DevOps), which is not 0. */
const lines = (r: QueueItem): number | undefined => (r.size.added === 'unknown' || r.size.deleted === 'unknown' ? undefined : r.size.added + r.size.deleted);
const sizeUnknown = (r: QueueItem): boolean => lines(r) === undefined;

/**
 * "Waiting on me" (the owner's decision 2): I, or a team I am in, am a requested reviewer (a re-request counts, after
 * a push or after my own response) and I have not responded since the later of the last push and the last request.
 * Mentions and unanswered replies are the separate "Replies waiting on me".
 */
export function waitingOnMe(f: ReviewFacts): boolean {
  if (!f.requestedMe && !f.requestedTeam) return false;
  const since = Math.max(f.lastPushAt, f.reRequestedAt ?? 0);
  return f.myLastResponseAt === undefined || f.myLastResponseAt <= since;
}

export interface ViewDef extends Pick<QueueViewInfo, 'label' | 'group' | 'hint'> {
  matches(r: ViewRecord): boolean;
  /**
   * A PR this view cannot judge because a fact it needs is unknown (F02 plan D5a). It is left out, never guessed in or out,
   * and the hint says how many and why. Only views that read such a fact have one.
   */
  unjudged?: { why: string; test(r: ViewRecord): boolean };
}

const raisedByAuto = (r: QueueItem): boolean => r.ai.state === 'findings' && r.ai.raised;
const unownedAgent = (r: QueueItem): boolean => r.author.kind === 'agent' && r.author.ownerUnknown !== true && r.author.directedBy === undefined;
const isNumber = (v: number | 'unknown'): v is number => v !== 'unknown';

/** The views, as the walkthrough names them, in the order the left column lists them. The wording of the hints is the product's. */
export const VIEWS: Readonly<Record<QueueViewId, ViewDef>> = {
  mine: { label: 'Waiting on me', group: 'My queue', hint: 'PRs where you, or a team you are in, are a requested reviewer and you have not responded since the last push, ranked.', matches: (r) => waitingOnMe(r.facts) },
  raised: { label: 'Raised by auto-review', group: 'My queue', hint: 'PRs your auto-review rules flagged for you. Findings stay in the app until you post them.', matches: raisedByAuto, unjudged: { why: 'no auto-review has run on them', test: (r) => r.ai.state === 'not-run' } },
  convo: {
    label: 'Replies waiting on me',
    group: 'My queue',
    hint: 'PRs with a thread where someone is waiting on your answer, and mentions.',
    matches: (r) => (isNumber(r.repliesWaiting) && r.repliesWaiting > 0) || r.facts.mentionsMe,
    unjudged: { why: 'whether a reply waits on you is not known yet, so only mentions count', test: (r) => r.repliesWaiting === 'unknown' && !r.facts.mentionsMe },
  },
  team: { label: 'My teams', group: 'My queue', hint: 'Review requests to any team you belong to.', matches: (r) => r.facts.requestedTeam },
  authored: { label: 'My PRs needing action', group: 'My queue', hint: 'Your PRs with unresolved threads, failing checks or conflicts.', matches: (r) => r.facts.authoredByMe && (r.openThreads > 0 || r.checks === 'fail' || r.conflict === true) },
  fast: {
    label: 'Low-risk fast path',
    group: 'My queue',
    hint: 'Docs, tests and dev-dependency PRs with green checks, never a draft. A path rule plus a content check; AI findings never make a PR lower risk.',
    matches: (r) => r.draft !== true && r.risk === 'low' && r.checks === 'pass' && r.conflict === false && (lines(r) ?? Infinity) < FAST_PATH_MAX_LINES,
    unjudged: { why: 'their risk is not assessed yet, the platform has not said whether they merge, or it gives no line counts to size them by', test: (r) => r.draft !== true && (r.risk === 'unknown' || r.conflict === 'unknown' || sizeUnknown(r)) },
  },
  stale: { label: 'Past p75 wait', group: 'Attention', hint: "Waiting longer than the team's p75 pickup time.", matches: (r) => r.waitHours > r.p75Hours },
  unowned: { label: 'Unowned agent PRs', group: 'Attention', hint: 'Agent PRs with no accountable human. Assign one, or they auto-close.', matches: unownedAgent, unjudged: { why: 'who directs an agent is not known yet', test: (r) => r.author.kind === 'agent' && r.author.ownerUnknown === true } },
  big: { label: 'Over size budget', group: 'Attention', hint: 'More changed lines than the size budget. Ask for a split before review.', matches: (r) => (lines(r) ?? 0) > r.size.budget, unjudged: { why: 'their size is not known: the platform gives no line counts', test: sizeUnknown } },
  ready: {
    label: 'Ready to merge',
    group: 'Attention',
    hint: 'The platform would let it merge: every requirement it has is met. A draft is never ready to merge.',
    // The readiness is the one answer (F05); a row without it (the sample queue) is judged by its own fields as before.
    matches: (r) => (r.readiness === undefined ? r.draft !== true && r.checks === 'pass' && isNumber(r.approvals.need) && r.approvals.have >= r.approvals.need && r.openThreads === 0 && r.conflict === false : r.draft !== true && r.readiness.state === 'ready'),
    unjudged: {
      why: 'what the platform requires of them, or whether they can merge, is not known yet',
      test: (r) => r.draft !== true && (r.readiness === undefined ? r.checks === 'pass' && (r.approvals.need === 'unknown' || r.conflict === 'unknown') : r.readiness.state === 'unknown'),
    },
  },
  gh: { label: 'GitHub', group: 'Sources', hint: 'All open PRs from your GitHub organisations.', matches: (r) => r.source === 'github' },
  ado: { label: 'Azure DevOps', group: 'Sources', hint: 'All open PRs from your Azure DevOps projects.', matches: (r) => r.source === 'ado' },
  agent: { label: 'Agent-authored', group: 'Sources', hint: 'PRs opened by coding agents.', matches: (r) => r.author.kind === 'agent' },
  all: { label: 'All open', group: 'Sources', hint: 'Every open PR across both platforms.', matches: () => true },
};

/** The views a PR is in: every view whose predicate holds. */
export const membership = (r: ViewRecord): QueueViewId[] => QUEUE_VIEW_IDS.filter((id) => VIEWS[id].matches(r));
