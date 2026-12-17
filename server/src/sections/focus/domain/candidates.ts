import type { QueueRecord } from '../../ranking/index.js';

/**
 * A PR Focus may list: the queue's record, which may say it is a draft (AC-F02-1.5). Focus reads the same candidates as the Full
 * queue and does not re-read the cache or score (plan D2).
 */
export type FocusCandidate = QueueRecord & { draft?: boolean };

export interface Candidates {
  /** What Focus may list. */
  open: readonly FocusCandidate[];
  /** Drafts left out, counted and never listed. */
  hiddenDrafts: number;
}

/**
 * Leaves out every draft while the queue's "Show draft PRs" setting is off, whoever opened it (F03 FR-022, plan D14): a draft is
 * between its author and their CI, so it asks nothing of the team yet. The queue's adapter already does this; Focus does it
 * again so that Critical, each reason, Your PRs, the tile counts and the count cannot include a draft if an adapter forgets. When
 * the setting is on a draft stays, and the card says "Draft".
 */
export function selectCandidates(records: readonly FocusCandidate[], showDrafts: boolean): Candidates {
  if (showDrafts) return { open: records, hiddenDrafts: 0 };
  const open = records.filter((r) => r.draft !== true);
  return { open, hiddenDrafts: records.length - open.length };
}
