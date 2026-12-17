import {
  FOCUS_REASON_CONTRACT_VERSION, type Explanation, type FactSnapshot, type FocusReason, type MatchedCriterion,
} from '@prdash/contracts';
import { FOCUS_EXCERPT_MAX, UNKNOWN, type FocusAction, type FocusReasonEntry, type FocusReasonId } from '@prdash/shared';
import type { FocusCandidate } from '../candidates.js';

/**
 * What the reasons need that is not a fact of the snapshot: the detail other sections read (who requested, the top finding, the
 * owning rule, the mention). Each part is optional: where a port has not supplied it the card says "not known" (the literal
 * `unknown`), never a guess and never a zero (F03 FR-021). T009 fills it from the ports; until a section ships, a dev fixture does.
 */
export interface ReasonExtras {
  requested?: { by?: string; at?: number; via?: string };
  finding?: { severity: 'high' | 'medium' | 'low'; file: string; line?: number; text: string; model?: string; ageHours?: number; more: number };
  owner?: { rule: string; pattern: string; via: 'codeowners' | 'path-policy'; ownedFiles?: number };
  mention?: { excerpt: string; author?: string; ageHours?: number; location?: string; threadId: string };
  waiting?: readonly { author: string; excerpt: string }[];
}

/** Everything a reason's card block is built from. Pure data in, a block out. */
export interface ReasonContext {
  record: FocusCandidate;
  snapshot: FactSnapshot;
  /** The enabled `view` criteria that were `true` for this PR; membership is theirs, not the reason's. */
  matched: readonly MatchedCriterion[];
  extras: ReasonExtras;
}

/**
 * A Focus reason: presentation in code, membership in data (plan D1). `applies` is the contract's; `block` is the card block of
 * data-model.md. No reason imports `actions`, `connectors` or `agent-runner`, and none reads an `ai.*` fact to hide, snooze or hold.
 */
export interface FocusReasonModule extends FocusReason {
  readonly reasonId: FocusReasonId;
  /** An icon id the screen maps to its set. */
  readonly icon: string;
  /** The short word a card shows, with a tooltip. */
  readonly tag: string;
  block(ctx: ReasonContext): FocusReasonEntry;
}

/** Cuts text to a ceiling, ending in an ellipsis, so a long excerpt can never break the card schema. */
export const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`);
export const excerptOf = (text: string): string => clip(text, FOCUS_EXCERPT_MAX);
export const nameOf = (text: string): string => clip(text, 120);

/** The value, or the literal `unknown` when the port did not supply it. */
export const orUnknown = <T>(v: T | undefined): T | typeof UNKNOWN => (v === undefined ? UNKNOWN : v);

/** A fact of the snapshot as a boolean, or `unknown` when the engine could not tell. */
export function boolFact(s: FactSnapshot, fact: string): boolean | typeof UNKNOWN {
  const v = s.get(fact);
  return typeof v === 'boolean' ? v : UNKNOWN;
}

/** Review is the one action every card offers: Approve unlocks only inside the review, after every file is viewed (AC-F03-6.1). */
export const reviewAction: FocusAction = { kind: 'review', label: 'Review' };

export function defineReason(def: {
  reasonId: FocusReasonId; order: 1 | 2 | 3 | 4 | 5; icon: string; tag: string; why: string; block(ctx: ReasonContext): FocusReasonEntry;
}): FocusReasonModule {
  return {
    id: def.reasonId, reasonId: def.reasonId, contract: 'focus-reason', contractVersion: FOCUS_REASON_CONTRACT_VERSION, order: def.order,
    section: `focus.${def.reasonId}`, icon: def.icon, tag: def.tag, block: def.block,
    // The host calls this when at least one criterion of the section was true; it explains, and never decides membership.
    applies: (_s: FactSnapshot, matched: readonly MatchedCriterion[]): { why: Explanation; card: string } | null =>
      matched.length === 0 ? null : { why: { text: def.why, data: { criteria: matched.map((m) => m.id) } }, card: def.tag },
  };
}
