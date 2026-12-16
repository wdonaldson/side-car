// Ranking signal (section: ranking) and Focus reason (section: focus). See ADR-0013, ADR-0014.

import type { Extension, Explanation } from './extension.js';
import type { FactSnapshot } from './criteria.js';

export const RANKING_SIGNAL_CONTRACT_VERSION = '1.0.0';
export const FOCUS_REASON_CONTRACT_VERSION = '1.0.0';

/**
 * AI input is a raise-only view: ai.raised and severities. The host clamps any
 * AI-sourced contribution below zero to zero (principle II).
 */
export interface RankingSignal extends Extension {
  readonly contract: 'ranking-signal';
  readonly usesAi: boolean;
  score(s: FactSnapshot): { points: number; why: Explanation } | null;
}

export interface FocusReason extends Extension {
  readonly contract: 'focus-reason';
  readonly order: 1 | 2 | 3 | 4 | 5;
  applies(s: FactSnapshot): { why: Explanation; card: string } | null;
}
