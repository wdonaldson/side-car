// The persistence ports of `sync` (F01, data-model.md): sources and their scope nodes, the platform PR cache, involvement,
// and sync state. Types only. They live here, not in `sync`, so the SQLite adapters in `storage` (tier 1) can implement them
// without importing another section (same as the Activity log and the cost ledger).
//
// Rules every adapter follows: natural key plus the platform's stable id, UTC integer ms, no secret in any column, opaque JSON
// as text, a write is one transaction (and joins the caller's, when called on the job queue's connection).

import type { AccountKind, InvolvementReason, PrState, PullRequestDetail } from './source-connector.js';
import type { PrKey } from './storage.js';

export const SYNC_STORE_CONTRACT_VERSION = '1.0.0';

export type SourceAccess = 'ok' | 'no-access' | 'sso-required' | 'unreachable';

/** A connected host or organisation. `ownerId` is the person who added it. */
export interface SourceRow {
  /** `gh:github.com`, `gh:ghe.contoso.test`, `ado:dev.azure.com/contoso`. */
  id: string;
  ownerId: string;
  platform: 'github' | 'ado';
  /** What the user typed, normalised. */
  baseUrl: string;
  /** `github.com`, `ghec`, `ghes`, `ado-services`, `ado-server`. */
  edition: string;
  displayName: string;
  addedAt: number;
  lastDiscoveredAt: number | null;
  access: SourceAccess;
}

/** An organisation, project or repository under a source, keyed by the settings scope key. */
export interface ScopeNodeRow {
  naturalKey: string;
  sourceId: string;
  level: 'org' | 'project' | 'repo';
  /** The parent's natural key. */
  parent: string | null;
  /** The platform's stable id (GitHub node id, ADO GUID): a rename or transfer updates the label, not the identity. */
  platformId: string;
  name: string;
  defaultBranch: string | null;
  archived: boolean;
  seenAt: number;
  access: 'ok' | 'no-access' | 'sso-required';
}

export interface SourceStore {
  /** Inserts or replaces a source by id. */
  put(row: SourceRow): Promise<void>;
  get(id: string): Promise<SourceRow | undefined>;
  /** The owner's sources, oldest first. */
  list(ownerId: string): Promise<SourceRow[]>;
  /** Removes the source and everything cached under it (nodes, PRs and their children, cursors, budget, cycles, identity, groups). The change-event log keeps its rows. */
  remove(id: string): Promise<void>;
  /**
   * Inserts or updates nodes by natural key. A node whose `platformId` is already held under another natural key in the same
   * source is the same node renamed or transferred: the row keeps its identity, takes the new key, name and parent, and its
   * children's `parent` follows.
   */
  putNodes(nodes: readonly ScopeNodeRow[]): Promise<void>;
  nodes(sourceId: string): Promise<ScopeNodeRow[]>;
  node(naturalKey: string): Promise<ScopeNodeRow | undefined>;
  /** Deletes nodes of a source last seen before `seenBefore` (they disappeared from the platform) and returns how many went. */
  forgetNodes(sourceId: string, seenBefore: number): Promise<number>;
}

/** What a credential says about itself, and the groups it can read (what `directory` is fed from). */
export interface SourceIdentityRow {
  sourceId: string;
  login: string;
  platformUserId: string;
  email: string | null;
  emailVerified: boolean | null;
  displayName: string | null;
  kind: AccountKind;
  groupsReadable: boolean | null;
  /** The token scopes the platform reported: names only, never a credential. */
  scopesSeen: readonly string[];
  observedAt: number;
}

export interface SourceGroupRow {
  sourceId: string;
  groupRef: string;
  name: string;
  kind: 'team' | 'group';
  parent: string | null;
  /** Logins of the members the credential can read; null when it cannot. */
  members: readonly string[] | null;
  observedAt: number;
}

export interface SourceIdentityStore {
  put(row: SourceIdentityRow): Promise<void>;
  get(sourceId: string): Promise<SourceIdentityRow | undefined>;
  /** Replaces a source's groups with exactly these. */
  replaceGroups(sourceId: string, groups: readonly SourceGroupRow[]): Promise<void>;
  groups(sourceId: string): Promise<SourceGroupRow[]>;
}

/** Says whether a repo scope (its natural key) is shown: the resolved `sync.excluded`, passed in so no column holds it. */
export type ScopeVisibility = (scopeKey: string) => boolean;

export interface CachedPullRequest {
  detail: PullRequestDetail;
  sourceId: string;
  /** The natural key of the repo scope node the PR is in. */
  scopeKey: string;
  fetchedAt: number;
  /** Set when a sync could not refresh it (offline, rate limited); null when current. */
  staleSince: number | null;
}

export interface PrListItem {
  prKey: PrKey;
  sourceId: string;
  scopeKey: string;
  repo: string;
  number: number;
  title: string;
  state: PrState;
  draft: boolean;
  authorLogin: string;
  headSha: string;
  updatedAt: number;
  fetchedAt: number;
  staleSince: number | null;
}

export interface PrListQuery {
  sourceId?: string;
  state?: PrState;
  /** Applied to every row's scope key; omit to see everything. */
  visible?: ScopeVisibility;
}

export interface PullRequestStore {
  /** Writes the PR and replaces its children in one transaction. `created` is false when the row was already there (by key or by platform id). */
  upsert(pr: { detail: PullRequestDetail; sourceId: string; scopeKey: string; fetchedAt: number }): Promise<{ created: boolean }>;
  /** The PR by its key or by an old key (an alias). */
  get(prKey: PrKey): Promise<CachedPullRequest | undefined>;
  /** The current key for a key or an old key. */
  resolve(prKey: PrKey): Promise<PrKey | undefined>;
  list(query?: PrListQuery): Promise<PrListItem[]>;
  /** A rename or transfer: the row, its children and its involvement stay; the old key becomes an alias. */
  rekey(oldKey: PrKey, newKey: PrKey): Promise<void>;
  /** Marks every open PR of a source fetched before `before` as stale since `since`. Returns how many. */
  markStale(sourceId: string, before: number, since: number): Promise<number>;
  remove(prKey: PrKey): Promise<void>;
  /** Deletes merged and closed PRs last updated before `before`, with their children. Returns how many. */
  pruneClosed(before: number): Promise<number>;
}

export interface InvolvementRow {
  prKey: PrKey;
  accountId: string;
  reason: InvolvementReason;
  firstSeenAt: number;
  lastSeenAt: number;
}

/** Why a PR is in the user's world, as a union across searches: one row per (PR, account, reason). The PR must be cached first. */
export interface InvolvementStore {
  touch(prKey: PrKey, accountId: string, reasons: readonly InvolvementReason[], at: number): Promise<void>;
  forPr(prKey: PrKey): Promise<InvolvementRow[]>;
  forAccount(accountId: string): Promise<{ prKey: PrKey; reasons: InvolvementReason[]; firstSeenAt: number; lastSeenAt: number }[]>;
  /** Deletes the account's rows on this source's PRs that no search has seen since `before`. Returns how many. */
  dropUnseen(sourceId: string, accountId: string, before: number): Promise<number>;
}

export interface SyncCursorRow {
  sourceId: string;
  /** A scope's natural key, or '' for the whole source. */
  scopeKey: string;
  /** `changes`, `involvement`, ... */
  kind: string;
  /** Platform time the next read starts from. */
  cursorAt: number | null;
  /** An opaque page token. */
  cursorToken: string | null;
  lastFullAt: number | null;
  overlapMs: number;
}

export interface RateBudgetRow {
  sourceId: string;
  limit: number;
  remaining: number;
  used: number;
  resetAt: number;
  /** When the source may try again; null if open. */
  resumeAt: number | null;
  observedAt: number;
  kind: 'primary' | 'secondary' | 'retry-after';
}

export type SyncCycleState = 'running' | 'ok' | 'partial' | 'failed' | 'skipped';
export type SyncTrigger = 'scheduled' | 'manual' | 'catch-up';

export interface SyncCycleRow {
  id: string;
  sourceId: string;
  startedAt: number;
  finishedAt: number | null;
  state: SyncCycleState;
  partialReason: string | null;
  resumeAt: number | null;
  prsChanged: number;
  events: number;
  apiCalls: number;
  rateRemaining: number | null;
  trigger: SyncTrigger;
  correlationId: string;
}

export interface SyncStateStore {
  getCursor(sourceId: string, scopeKey: string, kind: string): Promise<SyncCursorRow | undefined>;
  putCursor(row: SyncCursorRow): Promise<void>;
  /** Forgets the cursors of one scope, or of the whole source when no scope is given (a full re-read). */
  clearCursors(sourceId: string, scopeKey?: string): Promise<void>;
  getBudget(sourceId: string): Promise<RateBudgetRow | undefined>;
  putBudget(row: RateBudgetRow): Promise<void>;
  startCycle(row: SyncCycleRow): Promise<void>;
  /** Updates the fields given; `id` and `sourceId` do not change. */
  finishCycle(id: string, patch: Partial<Omit<SyncCycleRow, 'id' | 'sourceId'>>): Promise<void>;
  cycle(id: string): Promise<SyncCycleRow | undefined>;
  /** The newest cycle of a source, whatever its state. */
  latestCycle(sourceId: string): Promise<SyncCycleRow | undefined>;
  /** The newest cycle that finished `ok`: when "Synced" last meant it. */
  latestOkCycle(sourceId: string): Promise<SyncCycleRow | undefined>;
  recentCycles(sourceId: string, limit: number): Promise<SyncCycleRow[]>;
  pruneCycles(before: number): Promise<number>;
}
