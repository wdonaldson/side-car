// The persistence port for the Activity log (ADR-0017, ADR-0010). Types only. It lives here, not in `activity`, so the
// SQLite adapter in `storage` (tier 1) can implement it without importing another section.

import type { ActivityKind } from './activity.js';

export const ACTIVITY_STORE_CONTRACT_VERSION = '1.0.0';

/**
 * One row of `activity_entry`, in camelCase. `correlation` and `data` are JSON text, already redacted by the service:
 * an adapter stores them as given.
 */
export interface ActivityRow {
  id: string;
  ownerId: string;
  kind: ActivityKind;
  at: number;
  subject: string | null;
  summary: string;
  why: string | null;
  /** For posts: the click that authorized it. */
  actionId: string | null;
  runId: string | null;
  costMicros: number | null;
  durationMs: number | null;
  correlation: string;
  data: string;
}

export interface ActivityFilter {
  ownerId: string;
  kinds?: readonly ActivityKind[];
  /** A PR key, scope ref or source id, matched exactly. */
  subject?: string;
  /** Inclusive lower and exclusive upper bound, UTC ms. */
  from?: number;
  to?: number;
  limit: number;
}

/** Where retention (AC-F13-4.4) cuts: entries of every kind but `post` older than `before`, posts older than `postsBefore`. UTC ms. */
export interface ActivityCutoffs {
  before: number;
  postsBefore: number;
}

/** Append-only apart from retention: nothing edits an entry. */
export interface ActivityStore {
  append(row: ActivityRow): Promise<void>;
  /** Newest first (`at` descending, then insertion order descending), at most `limit` rows, only this owner's. */
  query(filter: ActivityFilter): Promise<ActivityRow[]>;
  /** Deletes this owner's entries past their age and returns how many went. The only deletion there is. */
  prune(ownerId: string, cutoffs: ActivityCutoffs): Promise<number>;
}
