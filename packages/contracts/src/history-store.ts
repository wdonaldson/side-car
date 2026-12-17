// The persistence port for History: closed PRs the user took part in through the app (F02 US7, AC-F02-7.1 to 7.3).
// Types only. It lives here, not in `activity`, so the SQLite adapter in `storage` (tier 1) can implement it without
// importing another section, like the Activity store (ADR-0010, ADR-0017).

export const HISTORY_STORE_CONTRACT_VERSION = '1.1.0';

/** The platform a PR lives on. */
export type PrPlatform = 'github' | 'ado';

/** The state the platform reported when the PR closed. `completed` and `abandoned` are Azure DevOps's words for merged and closed. */
export type FinalState = 'merged' | 'closed' | 'completed' | 'abandoned';

/** A comment the user wrote on the PR, kept as it was when the PR closed. */
export interface SnapshotComment {
  id: string;
  at: number;
  path?: string;
  line?: number;
  body: string;
}

/** A vote the user cast. */
export interface SnapshotVote {
  at: number;
  vote: 'approved' | 'requested-changes' | 'commented' | 'rejected';
}

/** One AI finding, as it was. Advisory: it never lowers risk or the approval bar. */
export interface SnapshotFinding {
  id: string;
  severity: 'high' | 'medium' | 'low';
  title: string;
  detail: string;
  path?: string;
  line?: number;
}

/** The AI state of the PR when it closed: always one of these four, never a missing value (AI is advisory, never "clean"). */
export type SnapshotAi = { state: 'findings' | 'none' } | { state: 'not-run' } | { state: 'skipped'; reason: string };

/** What the user said, voted and what the AI found, frozen at the final state fetch. Stored as JSON in `closed_pr.snapshot`. */
export interface PrSnapshot {
  comments: SnapshotComment[];
  votes: SnapshotVote[];
  ai: SnapshotAi;
  findings: SnapshotFinding[];
}

/** One row of `closed_pr`, in camelCase: a tracked PR that closed, with the final state fetched once. */
export interface ClosedPrRow {
  ownerId: string;
  prKey: string;
  platform: PrPlatform;
  /** `org/repo` on GitHub, `project/repo` on Azure DevOps. */
  repo: string;
  number: number;
  title: string;
  author: string;
  finalState: FinalState;
  /** UTC ms. */
  closedAt: number;
  /** The PR's page on the platform. */
  url: string;
  /** When the final state was fetched, UTC ms. It is fetched once; History causes no polling (AC-F02-7.3). */
  fetchedAt: number;
  snapshot: PrSnapshot;
}

export interface ClosedPrStore {
  /** Inserts or replaces the row for (ownerId, prKey): the final state of a PR is fetched once, then kept. */
  put(row: ClosedPrRow): Promise<void>;
  get(ownerId: string, prKey: string): Promise<ClosedPrRow | undefined>;
  /** Every row of this owner, in no particular order. History filters, sorts and pages in the read model. */
  list(ownerId: string): Promise<ClosedPrRow[]>;
  /** A PR that was reopened on the platform returns to the queue: its row goes. Returns whether there was one. */
  remove(ownerId: string, prKey: string): Promise<boolean>;
  /** Retention: deletes this owner's rows closed before `before` (UTC ms) and returns how many went. */
  prune(ownerId: string, before: number): Promise<number>;
}

/**
 * What the user did on a PR that decides whether it shows in History once it closes (AC-F02-7.1). The posts and AI runs
 * come from the Activity log; these are the rest, recorded by the feature that does them (viewing a file, pinning,
 * snoozing, assigning, and later the other kinds) through the recording port.
 */
export type InteractionRecordKind =
  | 'viewed-file' | 'commented' | 'replied' | 'approved' | 'voted' | 'requested-changes' | 'merged' | 'closed' | 'abandoned'
  | 'ai-review' | 'snoozed' | 'pinned' | 'assigned';

export interface InteractionRecord {
  ownerId: string;
  prKey: string;
  /** A ULID: one row per thing the user did. */
  id: string;
  kind: InteractionRecordKind;
  /** UTC ms. */
  at: number;
  /** A short plain-words line, for example the file that was viewed. May be empty. */
  summary: string;
}

export interface InteractionStore {
  /** Adds one interaction. Recording the same id twice keeps one row. */
  record(row: InteractionRecord): Promise<void>;
  /** The interactions of one PR, oldest first. */
  list(ownerId: string, prKey: string): Promise<InteractionRecord[]>;
}
