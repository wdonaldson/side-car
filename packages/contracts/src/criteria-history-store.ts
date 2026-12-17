// The persistence port for criterion history (F17, AC-F17-1.3 and AC-F17-3.2): every saved state of a criterion at a scope,
// kept forever, and what the editor needs to say "matches nothing for 30 days". Types only. It lives here, not in `criteria`,
// so the SQLite adapter in `storage` (tier 1) can implement it without importing another section (ADR-0010).
// The criteria themselves are a settings collection (`criteria.items`); this is only their history and one fact about use.

export const CRITERIA_HISTORY_STORE_CONTRACT_VERSION = '1.0.0';

/** Why a row was written. `delete` and `reset` rows keep the last value, so a deleted criterion can still be restored. */
export type CriterionAction = 'save' | 'restore' | 'import' | 'reset' | 'delete' | 'disable';

/** One saved state of one criterion at one scope. Append-only; a row is never changed or removed. */
export interface CriterionVersionRow {
  id: string;
  ownerId: string;
  scopeKey: string;
  criterionId: string;
  /** From 1, unique per (owner, scope, criterion); the store assigns it. */
  version: number;
  /** The Criterion as JSON, as saved. */
  value: string;
  action: CriterionAction;
  /** The version a `restore` copied; null for any other action. */
  restoredFrom: number | null;
  savedAt: number;
  savedBy: string;
}

/** What a caller supplies; the store adds the version. */
export type NewCriterionVersion = Omit<CriterionVersionRow, 'version'>;

export type AppendResult =
  | { ok: true; row: CriterionVersionRow }
  /** The caller read version `expected` as the latest, but another save got there first (the two-windows case). Nothing was written. */
  | { ok: false; reason: 'stale'; latest: number };

/** What the editor knows about use: when a criterion was first evaluated and when it last matched a PR. */
export interface CriterionSeenRow {
  ownerId: string;
  scopeKey: string;
  criterionId: string;
  firstEvaluatedAt: number;
  /** Null when it has never matched. */
  lastMatchedAt: number | null;
  /** The version last evaluated. */
  version: number;
}

export interface CriteriaHistoryStore {
  /**
   * Appends the next version. `expectedLatest` is the latest version the caller saw (0 when it saw none): if another save has
   * landed since, nothing is written and the answer is `stale`. The check and the write are one step.
   */
  append(row: NewCriterionVersion, expectedLatest: number): Promise<AppendResult>;
  /** Every saved state of a criterion at a scope, newest first. */
  list(ownerId: string, criterionId: string, scopeKey: string): Promise<CriterionVersionRow[]>;
  latest(ownerId: string, criterionId: string, scopeKey: string): Promise<CriterionVersionRow | undefined>;
  /** Every criterion's use at a scope. */
  seen(ownerId: string, scopeKey: string): Promise<CriterionSeenRow[]>;
  /**
   * Records an evaluation. The first call sets `firstEvaluatedAt`; a match sets `lastMatchedAt`; `version` follows the criterion.
   * Writes only when something changes, and answers whether it did.
   */
  markSeen(args: { ownerId: string; scopeKey: string; criterionId: string; at: number; matched: boolean; version: number }): Promise<boolean>;
}
