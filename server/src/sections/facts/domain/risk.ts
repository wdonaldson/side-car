import type { Tri, Trace } from '@prdash/contracts';

// The risk tier of a PR as a pure resolution (F04 T011, AC-F04-3.1, decision D1). The `risk-tier` criteria are evaluated by the engine
// and handed in, in the order of the criteria in force. The highest tier any matching rule gives is the tier, whatever the order, so a
// low rule listed first never lowers what a later high rule says. A rule that could not be judged and could set a higher tier makes the
// tier unknown: saying "medium" while "high" is not known would hide it. No rule matching is unknown, never "low". No AI input is read.

/** Lowest first; a tier name outside the table has no rank and is ignored. */
export const RISK_TIERS = ['low', 'medium', 'high'] as const;
export type RiskTier = (typeof RISK_TIERS)[number];

/** One enabled `risk-tier` criterion: its id, the `then.tier` it sets, and what it said about this PR. */
export interface RiskRuleResult {
  id: string;
  tier: string;
  result: Tri;
}

export interface RiskResult {
  tier: RiskTier | 'unknown';
  /** The first matching criterion at the winning tier; absent when the tier is unknown. */
  ruleMatched?: string;
  /** Why the tier is unknown. */
  reason?: 'no-rule-applies' | 'unevaluated';
  /** The rules that could not be judged and could have set a higher tier, so the explanation can say which fact was missing. */
  unevaluated?: readonly string[];
}

const rank = (tier: string): number => RISK_TIERS.indexOf(tier as RiskTier) + 1;

export function resolveRisk(rules: readonly RiskRuleResult[]): RiskResult {
  const ranked = rules.filter((x) => rank(x.tier) > 0);
  const held = ranked.filter((x) => x.result === true);
  // `reduce` keeps the first of equal ranks, which is the earlier criterion.
  const top = held.reduce<RiskRuleResult | undefined>((best, x) => (best === undefined || rank(x.tier) > rank(best.tier) ? x : best), undefined);
  const floor = top === undefined ? 0 : rank(top.tier);
  const unknown = ranked.filter((x) => x.result === 'unknown' && rank(x.tier) > floor).map((x) => x.id);
  if (unknown.length > 0) return { tier: 'unknown', reason: 'unevaluated', unevaluated: unknown };
  if (top === undefined) return { tier: 'unknown', reason: 'no-rule-applies' };
  return { tier: top.tier as RiskTier, ruleMatched: top.id };
}

/**
 * A rule's condition with the content conditions left out, so the path that also matched can be found: an `any` explains only the first condition that held, and
 * when that is a content one (a CI configuration changed) the path condition beside it is never asked. Only a condition that is an `any` at its root has such
 * a variant; undefined for any other shape, or when no path condition is left.
 */
export function withoutContent(when: unknown): Record<string, unknown> | undefined {
  if (typeof when !== 'object' || when === null) return undefined;
  const any = (when as { any?: unknown }).any;
  if (!Array.isArray(any)) return undefined;
  const kept = any.filter((child) => !JSON.stringify(child).includes('"content.'));
  return kept.length === 0 || kept.length === any.length ? undefined : { ...(when as Record<string, unknown>), any: kept };
}

/**
 * The first changed path a rule matched on, from the explanation of that one rule: the first node that held and names a `file.path`.
 * A rule that matched on content (a manifest or CI configuration the file list does not name) has none, and none is shown.
 */
export function firstPath(trace: Trace): string | undefined {
  const own = trace.facts['file.path'];
  if (trace.result === true && typeof own === 'string') return own;
  for (const child of trace.children ?? []) {
    const found = firstPath(child);
    if (found !== undefined) return found;
  }
  return undefined;
}
