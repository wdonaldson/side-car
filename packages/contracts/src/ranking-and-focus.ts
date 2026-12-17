// Ranking signal (section: ranking) and Focus reason (section: focus). See ADR-0013, ADR-0014.

import type { Extension, Explanation } from './extension.js';
import type { FactSnapshot } from './criteria.js';

export const RANKING_SIGNAL_CONTRACT_VERSION = '1.0.0';
export const FOCUS_REASON_CONTRACT_VERSION = '2.0.0';

/**
 * AI input is a raise-only view: ai.raised and severities. The host clamps any
 * AI-sourced contribution below zero to zero (principle II).
 */
export interface RankingSignal extends Extension {
  readonly contract: 'ranking-signal';
  readonly usesAi: boolean;
  score(s: FactSnapshot): { points: number; why: Explanation } | null;
}

/** An enabled `view` criterion that was `true` for the PR, as the card builder sees it (F03 plan D1). `unknown` never gets here. */
export interface MatchedCriterion {
  id: string;
  version: number;
  label: string;
}

/**
 * A Focus reason is presentation; membership is data. The host asks the criteria engine for the enabled `view` criteria whose
 * `then.section` is `section`, and calls `applies` only when at least one is `true`, passing those. `applies` writes the card's
 * line and the reason; it never decides membership, and where a fact is `unknown` it says so rather than guessing (F03 FR-021).
 */
export interface FocusReason extends Extension {
  readonly contract: 'focus-reason';
  readonly order: 1 | 2 | 3 | 4 | 5;
  /** The `focus.<id>` section whose view criteria decide membership. */
  readonly section: `focus.${string}`;
  applies(s: FactSnapshot, matched: readonly MatchedCriterion[]): { why: Explanation; card: string } | null;
}
