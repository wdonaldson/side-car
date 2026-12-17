import type { RateBudgetRow } from '@prdash/contracts';

/**
 * The rate budget arithmetic (AC-F01-3.1). Pure: the poll asks these questions of the platform's own numbers, so the reserve the
 * user left for their own tools (`sync.rateReservePercent`) and the wait a platform asked for (`Retry-After`) are one rule each, tested alone.
 */

export interface BudgetLeft {
  /** The allowance for the window, when the platform said what it is. */
  limit?: number | undefined;
  remaining: number;
}

/** True when what is left is below the share kept for the user's own tools; or nothing at all is left. Unknown without a limit. */
export function belowReserve(budget: BudgetLeft, reservePercent: number): boolean {
  if (budget.limit === undefined || budget.limit <= 0) return false;
  if (budget.remaining <= 0) return true;
  return (budget.remaining / budget.limit) * 100 < reservePercent;
}

export type ShutReason = 'rate-limited' | 'rate reserve reached';

/**
 * Whether a source may not be asked anything yet, and until when, from the budget last recorded for it. A wait the platform asked
 * for (a primary limit's reset, a secondary limit's `Retry-After`) comes first; then a window that was left below the reserve, until it resets.
 */
export function shutUntil(budget: RateBudgetRow | undefined, now: number, reservePercent: number): { reason: ShutReason; resumeAt: number } | undefined {
  if (budget === undefined) return undefined;
  if (budget.resumeAt !== null && budget.resumeAt > now) return { reason: 'rate-limited', resumeAt: budget.resumeAt };
  if (budget.resetAt > now && belowReserve(budget, reservePercent)) return { reason: 'rate reserve reached', resumeAt: budget.resetAt };
  return undefined;
}
