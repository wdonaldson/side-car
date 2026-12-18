// Source connector extension point. Section: connectors. See ADR-0013, ADR-0012.
// One contract suite runs against GitHub, Azure DevOps and the fake platform.

import type { Extension } from './extension.js';
import type { ActionContext } from './actions.js';
import type { ChangeSource } from './change-events.js';
import type { PrKey } from './storage.js';

export const SOURCE_CONNECTOR_CONTRACT_VERSION = '4.1.0';

/** Short-lived token for one call. Connectors never see a credential reference or read a secret file. */
export interface TokenSource { getToken(): Promise<{ reveal(): string; expiresAt?: number }> }

export interface ConnectorCapabilities {
  voteKinds: readonly string[];                       // GitHub: approve, request-changes, comment; ADO: 10, 5, -5, -10
  rerunChecks: 'all' | 'actions-only' | 'none';
  autoMerge: boolean;
  iterations: boolean;                                 // ADO iterations; GitHub uses head SHAs
  ownershipSource: 'codeowners' | 'path-policy' | 'none';
}

export interface SourceRef {
  sourceId: string;
  /** The host as the user knows it, normalised: `https://github.com`, `https://ghe.contoso.test`, `https://dev.azure.com/contoso`. */
  baseUrl: string;
  /** Which API layout the host speaks (`github.com`, `ghec`, `ghes`, `ado-services`, `ado-server`); the connector derives its URLs from it, never from the host name. Absent means the platform's cloud edition. */
  edition?: string;
}
export interface ScopeNodeDto {
  level: 'org' | 'repo';
  platformId: string;
  naturalKey: string;
  name: string;
  parent?: string;
  /** What the credential can do here: absent or `ok`, `no-access`, or `sso-required` (the token must be authorised for the organisation). A node that is not `ok` has no children. */
  access?: 'ok' | 'no-access' | 'sso-required';
}

// The platform-neutral PR model (F01 T001). Both connectors map to these and nothing else; feature code never sees a
// platform shape. Times are UTC milliseconds, taken from the platform, never from the poll. Optional fields are things one
// platform lacks, and the spec says how the app degrades without them.

export type PrState = 'open' | 'merged' | 'closed';
export type AccountKind = 'person' | 'service' | 'bot';
/** Who did something: a platform account, never a display name alone. */
export interface AccountRef { platformUserId: string; login: string; displayName?: string; kind: AccountKind }

export interface PullRequest {
  prKey: PrKey;
  /** The platform's stable id: a rename or a transfer changes `prKey`, not this. */
  platformId: string;
  repo: string;
  number: number;
  state: PrState;
  draft: boolean;
  title: string;
  /** Untrusted text: stored, never logged, always fenced in prompts. */
  body: string;
  author: AccountRef;
  baseRef: string;
  headRef: string;
  headSha: string;
  createdAt: number;
  updatedAt: number;
  closedAt?: number;
  mergedAt?: number;
  mergeable?: 'mergeable' | 'conflicting' | 'unknown';
  labels: readonly string[];
  /**
   * The accounts the platform lists as assigned (F04). Absent means the platform cannot say (Azure DevOps has no PR assignee, and an old
   * cached row); an empty list means it says there are none.
   */
  assignees?: readonly AccountRef[];
}

export interface Comment {
  platformId: string;
  author: AccountRef;
  /** Untrusted text. */
  body: string;
  createdAt: number;
  editedAt?: number;
  inReplyTo?: string;
}

export interface Thread {
  platformId: string;
  /** `review`: on a changed file; `issue`: a PR-level comment thread. */
  kind: 'review' | 'issue';
  path?: string;
  line?: number;
  side?: 'base' | 'head';
  /** The revision the thread was written on. */
  revisionId?: string;
  resolved: boolean;
  resolvedBy?: AccountRef;
  outdated: boolean;
  comments: readonly Comment[];
}

/** Someone asked to review: an account, a team (GitHub) or a group (Azure DevOps). */
export interface Reviewer {
  reviewerRef: string;
  kind: 'account' | 'team' | 'group';
  login: string;
  required: boolean;
  requestedAt?: number;
}

export type VoteValue = 'approved' | 'changes-requested' | 'commented' | 'waiting' | 'rejected' | 'none';
export interface Vote {
  reviewerRef: string;
  value: VoteValue;
  /** What the platform called it (GitHub `APPROVED`, ADO `10`), for display and keys. */
  platformValue: string;
  votedAt: number;
  revisionId?: string;
  /** The vote was cast on an older revision than the current head. */
  stale: boolean;
}

export type CheckState = 'pending' | 'success' | 'failure' | 'neutral' | 'skipped';
export interface Check {
  name: string;
  state: CheckState;
  required: boolean;
  /** The head or iteration it ran on. */
  revisionId: string;
  url?: string;
  startedAt?: number;
  completedAt?: number;
}

/** A merge requirement the platform enforces: GitHub branch protection or rulesets, Azure DevOps branch policies. */
export interface PolicyRequirement {
  name: string;
  kind: 'required-reviewers' | 'min-reviewers' | 'build' | 'comments-resolved' | 'work-item' | 'other';
  state: 'satisfied' | 'pending' | 'failing' | 'not-applicable';
  blocking: boolean;
  /** Path filters the requirement applies to (Azure DevOps required reviewers); absent means everywhere. */
  requiredPaths?: readonly string[];
  /** On `min-reviewers`: how many approvals are required (GitHub required approving review count, Azure DevOps minimum approver count). Absent means the platform did not say. */
  approvalsRequired?: number;
  /** On `min-reviewers`: whether the author's own vote counts (Azure DevOps). Absent means not known. */
  authorCounts?: boolean;
  /** On `min-reviewers` (GitHub): a code owner's approval is required. */
  codeOwnerReview?: boolean;
  /** On `required-reviewers` (Azure DevOps): who must approve; the path filter is `requiredPaths`. */
  requiredReviewers?: readonly { reviewerRef: string; login: string }[];
}

/** Why the connector could not read the rules for a branch, in the connectors' own error codes. */
export type MergeRulesCause = 'no-access' | 'not-found' | 'not-supported' | 'failed';

/**
 * What the connector could read of the rules for the PR's target branch. `read`: every source of rules the platform has answered
 * (a branch with no rules is `read` with nothing required). `partial`: one source answered and another could not. `unreadable`:
 * none answered, which is not the same as "nothing is required".
 */
export interface MergeRules {
  state: 'read' | 'partial' | 'unreadable';
  cause?: MergeRulesCause;
  /** The branch dismisses approvals when new commits are pushed. Absent means not known. */
  staleApprovalsDismissed?: boolean;
  /** The branch must be up to date before merge. Absent means not known. */
  upToDateRequired?: boolean;
  /**
   * The head branch is behind its base. Absent means not known: GitHub says so only when it is (BEHIND), or that it is not when the branch
   * must be up to date and every requirement is met. A platform with no such state never sets it.
   */
  behind?: boolean;
  /** Unresolved threads block the merge. Absent means not known. */
  threadResolutionRequired?: boolean;
  /**
   * `false` when the connector stopped reading the checks of the head commit before the end (more than it reads): a required check may be on
   * a page it did not see. Absent means every check was read, or the platform has no such limit.
   */
  checksComplete?: boolean;
}

/** A revision of the PR's code: a head commit (GitHub) or an iteration (Azure DevOps). */
export interface Iteration {
  revisionId: string;
  kind: 'head-sha' | 'iteration';
  sha: string;
  pushedAt: number;
  forcePush: boolean;
}

export interface ChangedPath {
  path: string;
  oldPath?: string;
  status: 'added' | 'modified' | 'removed' | 'renamed' | 'copied';
  /**
   * Changed lines, when the platform says. Absent means unknown, never zero: Azure DevOps gives the changed files without line
   * counts. Absent for a file makes the PR's size unknown; sums, size budgets and the fast path must not read it as 0.
   */
  additions?: number;
  deletions?: number;
  revisionId: string;
}

export interface WorkItemLink {
  ref: string;
  title: string;
  state: string;
  type?: string;
  priority?: number;
  tags: readonly string[];
  url?: string;
}

export interface PullRequestDetail extends PullRequest {
  reviewers: readonly Reviewer[];
  threads: readonly Thread[];
  votes: readonly Vote[];
  checks: readonly Check[];
  policies: readonly PolicyRequirement[];
  revisions: readonly Iteration[];
  files: readonly ChangedPath[];
  workItems: readonly WorkItemLink[];
  /**
   * The trailer and signature lines of the PR's commits (F04): one per line, at most 200 characters, at most 50 lines, without repeats,
   * in commit order. Untrusted text: stored as data, never logged. Absent means the commits could not be read (a truncated message, a
   * rate stop); an empty list means they were read and carry none.
   */
  commitTrailers?: readonly string[];
  /** What the connector could read of the target branch's rules. Absent: a row cached before this was read, treated as not read yet. */
  mergeRules?: MergeRules;
}

/** Why a PR is in the user's world: the involvement searches of the Platform notes. */
export type InvolvementReason = 'review-requested' | 'team-review-requested' | 'author' | 'mentioned' | 'code-owner' | 'involved';
export interface InvolvementHit { prKey: PrKey; reasons: readonly InvolvementReason[]; updatedAt: number }

export interface IdentityDto {
  platformUserId: string;
  login: string;
  kind: AccountKind;
  email?: string;
  /** The platform vouches for the address; only a verified email may link two accounts. */
  emailVerified?: boolean;
  displayName?: string;
  /** False when the credential cannot read team or group membership: the directory says what degrades. */
  groupsReadable?: boolean;
  /**
   * What the credential may do, by the platform's own names (`repo`, `read:org`), when the platform says. Names only,
   * never a value from the credential. Absent when the platform does not report them (a fine-grained token, Azure DevOps):
   * absent means unknown, not none. F12 shows these and warns when one a source needs is missing.
   */
  scopes?: readonly string[];
  /** When the credential stops working, in epoch milliseconds, when the platform says. Absent means unknown, not never. */
  tokenExpiresAt?: number;
}

export interface TeamDto {
  platformId: string;
  /** The handle people write: `org/slug` on GitHub (the form CODEOWNERS uses after the `@`), the group's display name on Azure DevOps. */
  name: string;
  kind: 'team' | 'group';
  parent?: string;
  /** Logins of the members the credential can read; absent when it cannot. */
  memberLogins?: readonly string[];
}

/** One line of CODEOWNERS (last match wins) or one required-reviewer policy with its path filter. */
export interface OwnershipRule {
  pattern: string;
  owners: readonly string[];
  source: 'codeowners' | 'path-policy';
  /** Rule order in its file or policy list: for CODEOWNERS, the last matching rule wins. */
  order: number;
  required: boolean;
}

export interface BudgetSnapshot { remaining: number; resetAt: number; limit?: number; used?: number }

/**
 * What a connector's errors say, whatever the platform. A connector throws an `Error` that carries these fields; sync reads
 * `code` and never parses a message. `retryAt` (UTC ms) is when a `rate-limited` source may try again.
 */
export type ConnectorErrorCode = 'rate-limited' | 'no-access' | 'sso-required' | 'unauthorized' | 'not-found' | 'unreachable' | 'unsupported';
export interface ConnectorError extends Error {
  readonly code: ConnectorErrorCode;
  readonly retryAt?: number;
  /** The HTTP status, when there was one. */
  readonly status?: number;
}

/** What a read is told besides the scopes it reads. */
export interface ReadOptions {
  /**
   * The scope keys the user excluded: a repo, or an org or project with repos under it. A read never asks the platform about
   * anything under them, so a connector that would search a whole owner (one query for many repos) names its repos instead.
   */
  excluded?: readonly string[];
}

export interface ConnectorReads {
  discover(src: SourceRef): AsyncIterable<ScopeNodeDto>;
  /**
   * Hints, not facts: the events it yields are `pr.updated` with `eventKey` `upd:<prKey>:<updatedAt>` and a `prKey`, one per
   * PR that changed in the scopes since the poller's cursor. Sync fetches the detail and derives the real events itself
   * (one implementation for both platforms, ADR-0011). Only the scopes it is given are read.
   *
   * `since` is the poller's cursor, UTC ms of platform time: only PRs updated at or after it are hinted, in any state, oldest
   * first, so a read cut short by a rate limit resumes from the last update it reached. Without it the scopes' open PRs are
   * hinted (a first sync) and the events are marked `backfill`.
   */
  changeSource(src: SourceRef, scopes: readonly string[], since?: number, options?: ReadOptions): ChangeSource;
  /** The PRs the user is involved in, with why, found by the platform's own searches. Only the scopes it is given are read. */
  involvement(src: SourceRef, scopes: readonly string[], signal: AbortSignal, options?: ReadOptions): AsyncIterable<InvolvementHit>;
  /** Rejects with a `ConnectorError` (`not-found`, `no-access`, `rate-limited`, ...). */
  getPrDetail(pr: PrKey): Promise<PullRequestDetail>;
  getFileContent(repo: string, sha: string, path: string): Promise<Uint8Array>;
  getOwnershipRules(repo: string, ref: string): Promise<OwnershipRule[]>;
  getIdentity(): Promise<IdentityDto>;                 // who the credential is: may be a service account
  listTeams(scope: string): AsyncIterable<TeamDto>;
  rateBudget(): BudgetSnapshot;
}

/** Every write takes an ActionContext. Exported only to the `actions` section. */
export interface ConnectorWrites {
  vote(ctx: ActionContext, pr: PrKey, vote: string, body?: string): Promise<{ platformRef: string }>;
  comment(ctx: ActionContext, pr: PrKey, body: string, location?: { path: string; line: number }): Promise<{ platformRef: string }>;
  reply(ctx: ActionContext, threadId: string, body: string): Promise<{ platformRef: string }>;
  setThreadState(ctx: ActionContext, threadId: string, resolved: boolean): Promise<void>;
  merge(ctx: ActionContext, pr: PrKey, method: string): Promise<void>;
  setAutoMerge(ctx: ActionContext, pr: PrKey, on: boolean): Promise<void>;
  setReviewers(ctx: ActionContext, pr: PrKey, add: readonly string[], remove: readonly string[]): Promise<void>;
  setAssignee(ctx: ActionContext, pr: PrKey, account: string): Promise<void>;
  setLabels(ctx: ActionContext, pr: PrKey, labels: readonly string[]): Promise<void>;
  close(ctx: ActionContext, pr: PrKey): Promise<void>;
  rerunChecks(ctx: ActionContext, pr: PrKey, names?: readonly string[]): Promise<void>;
}

export interface SourceConnector extends Extension {
  readonly contract: 'source-connector';
  readonly platform: string;                           // 'github', 'ado', 'fake'
  readonly capabilities: ConnectorCapabilities;
  create(src: SourceRef, tokens: TokenSource): { reads: ConnectorReads; writes: ConnectorWrites };
}
