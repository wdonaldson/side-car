/**
 * What the baseline needs to know about one pull request, the same for both platforms. A source (the synced data later, a
 * mock scenario now) produces these; nothing here reads a platform. Instants are epoch milliseconds. Logins, titles,
 * branches and paths exist only to classify and are never written to the output (docs/research/review-benchmarks.md 4.6).
 */
export type Platform = 'github' | 'ado';
export type PrState = 'merged' | 'abandoned' | 'open';

export interface PrFacts {
  platform: Platform;
  /** `org/repo` or `org/project/repo`: used to find the team, never written out. */
  repo: string;
  authorLogin: string;
  /** The platform says the author is a bot, an app or a service identity. */
  authorIsBot: boolean;
  labels: readonly string[];
  headRef: string;
  /** A co-author trailer or label says an AI assistant helped (the `ai_assisted` origin). */
  coAuthoredByAi: boolean;
  state: PrState;
  /** Still a draft: it has no ready time yet and is left out, counted in coverage. */
  draft: boolean;
  /** When review could start: creation, or the last "ready for review". */
  readyAt: number;
  /** The platform has no draft-to-ready timestamp, so `readyAt` is the creation time (ADO). */
  readyInferred: boolean;
  firstCommitAt: number | null;
  /** The first review activity by a human who is not the author. A bot's comment is not pickup. */
  firstReviewAt: number | null;
  firstApprovalAt: number | null;
  mergedAt: number | null;
  closedAt: number | null;
  /** Human approvals at merge. Zero on a merged PR means it merged without human approval. */
  humanApprovals: number;
  /** Human comments: inline plus review bodies plus conversation, excluding the author, bots and system messages. */
  humanComments: number;
  /** Lines added plus deleted, lockfiles, vendored and generated files excluded. Null when the platform does not give it. */
  changedLines: number | null;
  changedFiles: number | null;
  /** How many times reviewers asked for changes and the author pushed. Null when unknown. */
  reviewRounds: number | null;
  /** A revert PR for this one merged within 30 days. Null when not looked at. */
  revertedWithin30d: boolean | null;
}

export interface FactsQuery {
  /** Epoch ms: PRs whose ready time falls in `[start, end)`, plus the ones still open at `end`. */
  start: number;
  end: number;
}

export interface FactsResult {
  prs: PrFacts[];
  /** Pull requests the source could not read, with a reason. Counted in coverage, never silently dropped. */
  errors: { reason: string }[];
  /** Sources that could not be reached at all. */
  sourcesFailed: string[];
}

/** The port: the synced data in the app, a mock scenario in tests and demos. Read-only. */
export interface ReviewFactsSource {
  readonly id: string;
  load(query: FactsQuery): Promise<FactsResult>;
}

/** Business time between two instants, for one team's calendar. */
export interface Calendar {
  /** What the calendar is, for the config hash: zone, days, hours, holiday count. */
  readonly id: string;
  /** The length of one business day, for "unreviewed for over one business day". */
  readonly dayMs: number;
  businessMs(from: number, to: number): number;
}
