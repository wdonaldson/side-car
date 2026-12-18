// The Full queue's views as data (F02 T010, US3; F17 T015). A view is a criterion of kind `view`: the engine decides which PRs it
// holds, and the count beside a view is the length of the rows that same decision selects, so the two cannot differ
// (AC-F02-3.1). What is here is what the queue adds around the engine: the words the built-in views have always carried, the
// order and groups, and the verdict of every view for a PR. Pure: nothing here reads or writes.

import type { Tri } from '@prdash/contracts';
import { QUEUE_VIEW_ALIASES, type QueueItem, type QueueViewInfo } from '@prdash/shared';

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
  /**
   * The risk tier `facts.risk` gave this PR at its repository's scope (F04 T025). Present where the port reads the engine's facts, and the views
   * then use it as it is; absent where there is no engine (the sample queue), and the views work the tier out from the rules.
   */
  risk?: QueueItem['risk'];
}

/** One changed file as the file rules see it: its path and what kind of file it is (docs, test, lockfile, source, ...). */
export interface RecordFile {
  path: string;
  kind: string;
  /** What the PR does to the file, as the platform said; the content check reads it (a removed file is not a new install script). */
  status: 'added' | 'modified' | 'removed' | 'renamed' | 'copied';
}

/** A PR the queue holds: the row and the facts the views need. `files` is absent where the kinds are not known (the PR cache has none yet): the fast path then cannot judge it. */
export type ViewRecord = QueueItem & { facts: ReviewFacts; files?: readonly RecordFile[] };

/** A PR counts as small enough for the low-risk fast path below this many changed lines (the content check). */
export const FAST_PATH_MAX_LINES = 300;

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

/** One view of the left column, as the engine's `view` criteria and the words of the built-ins make it. */
export interface ViewSpec extends Pick<QueueViewInfo, 'id' | 'label' | 'group' | 'hint'> {
  /** The criterion this view is, and the version of it in force. */
  criterionId: string;
  version: number;
  /** What a PR the view could not judge is missing (F02 plan D5a): the count of them is said in the hint. Only views that read such a fact have one. */
  why?: string;
}

/** The views in the order the left column lists them, and the verdict of each for a PR: `unknown` is left out, never guessed in or out. */
export interface ViewSet {
  views: readonly ViewSpec[];
  verdicts(record: ViewRecord): ReadonlyMap<string, Tri>;
  /** Told, on each read, whether each view's criterion matched a PR: only the ones that were judged over every open PR, so "matches nothing" is never said of a criterion that could not be judged. */
  observe?(results: readonly { criterionId: string; version: number; matched: boolean }[]): void;
}

/** The queue's id for a view: the short alias of a built-in (`mine`), else the criterion's own id (`view.custom.reviews-for-api`). */
const ALIAS_OF: ReadonlyMap<string, string> = new Map(Object.entries(QUEUE_VIEW_ALIASES).map(([alias, criterion]) => [criterion, alias]));
export const viewIdOf = (criterionId: string): string => ALIAS_OF.get(criterionId) ?? criterionId;

/** The queue's names for the groups of a view criterion's `section`. */
export const GROUPS: Readonly<Record<string, QueueViewInfo['group']>> = { 'my-queue': 'My queue', attention: 'Attention', sources: 'Sources' };

/** The wording of the built-in views (the product's), by queue id; a custom view uses its criterion's description. */
export const BUILTIN_HINTS: Readonly<Record<string, { hint: string; why?: string }>> = {
  mine: { hint: 'PRs where you, or a team you are in, are a requested reviewer and you have not responded since the last push, ranked.' },
  raised: { hint: 'PRs your auto-review rules flagged for you. Findings stay in the app until you post them.', why: 'no auto-review has run on them' },
  convo: { hint: 'PRs with a thread where someone is waiting on your answer, and mentions.', why: 'whether a reply waits on you is not known yet, so only mentions count' },
  team: { hint: 'Review requests to any team you belong to.' },
  authored: { hint: 'Your PRs with unresolved threads, failing checks or conflicts.' },
  fast: {
    hint: 'Docs, test and lockfile PRs under 300 changed lines with green checks and no conflict, never a draft. A path rule plus a content check; AI findings never make a PR lower risk.',
    why: 'their risk could not be worked out from the files they change, which files they change is not known, the platform has not said whether they merge, or it gives no line counts to size them by',
  },
  stale: { hint: "Waiting longer than the team's p75 pickup time." },
  unowned: { hint: 'Agent PRs with no accountable human. Assign one, or they auto-close.', why: 'who directs an agent is not known yet' },
  big: { hint: 'More changed lines than the size budget. Ask for a split before review.', why: 'their size is not known: the platform gives no line counts' },
  ready: { hint: 'The platform would let it merge: every requirement it has is met. A draft is never ready to merge.', why: 'what the platform requires of them, or whether they can merge, is not known yet' },
  gh: { hint: 'All open PRs from your GitHub organisations.' },
  ado: { hint: 'All open PRs from your Azure DevOps projects.' },
  agent: { hint: 'PRs opened by coding agents.' },
  all: { hint: 'Every open PR across both platforms.' },
};

/** Thrown when a query names a view that is not an enabled `view` criterion; the route answers 404. */
export class UnknownViewError extends Error {
  constructor(readonly view: string) {
    super(`there is no view "${view}"`);
    this.name = 'UnknownViewError';
  }
}
