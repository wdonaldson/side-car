import type { RateBudgetRow } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { belowReserve, shutUntil } from '../domain/budget.js';

// F01 T021: the rate budget arithmetic (AC-F01-3.1). Pure: what a poll may spend, kept from the platform's own numbers. The reserve is
// the share of the allowance left for the user's own tools (`sync.rateReservePercent`).

const NOW = Date.UTC(2026, 11, 16, 12);
const MIN = 60_000;
const row = (over: Partial<RateBudgetRow> = {}): RateBudgetRow =>
  ({ sourceId: 'gh:github.com', limit: 5000, remaining: 4000, used: 1000, resetAt: NOW + 30 * MIN, resumeAt: null, observedAt: NOW - MIN, kind: 'primary', ...over });

describe('below the reserve', () => {
  it('is false while more than the reserve is left, and true below it', () => {
    expect(belowReserve({ limit: 5000, remaining: 501 }, 10)).toBe(false);
    expect(belowReserve({ limit: 5000, remaining: 500 }, 10)).toBe(false);
    expect(belowReserve({ limit: 5000, remaining: 499 }, 10)).toBe(true);
  });

  it('is never true for a reserve of zero, unless nothing at all is left', () => {
    expect(belowReserve({ limit: 5000, remaining: 1 }, 0)).toBe(false);
    expect(belowReserve({ limit: 5000, remaining: 0 }, 0)).toBe(true);
  });

  it('is false when the platform has not said what the allowance is', () => {
    expect(belowReserve({ remaining: 0 }, 10)).toBe(false);
    expect(belowReserve({ limit: 0, remaining: 0 }, 10)).toBe(false);
  });

  it('reads a reserve as a percentage of the limit, not of what is left', () => {
    expect(belowReserve({ limit: 100, remaining: 9 }, 10)).toBe(true);
    expect(belowReserve({ limit: 100, remaining: 10 }, 10)).toBe(false);
  });
});

describe('a source that is shut', () => {
  it('is open with no budget on record, or one with room and no wait', () => {
    expect(shutUntil(undefined, NOW, 10)).toBeUndefined();
    expect(shutUntil(row(), NOW, 10)).toBeUndefined();
  });

  it('is shut until the time the platform said to wait, a Retry-After', () => {
    expect(shutUntil(row({ remaining: 0, resumeAt: NOW + 2 * MIN, kind: 'retry-after' }), NOW, 10)).toEqual({ reason: 'rate-limited', resumeAt: NOW + 2 * MIN });
  });

  it('is open again once that time has passed', () => {
    expect(shutUntil(row({ resumeAt: NOW - 1, kind: 'retry-after' }), NOW, 10)).toBeUndefined();
    expect(shutUntil(row({ resumeAt: NOW }), NOW, 10)).toBeUndefined();
  });

  it('is shut until the window resets when what is left is below the reserve', () => {
    expect(shutUntil(row({ remaining: 400 }), NOW, 10)).toEqual({ reason: 'rate reserve reached', resumeAt: NOW + 30 * MIN });
  });

  it('is open when the window that held the low count has already reset', () => {
    expect(shutUntil(row({ remaining: 400, resetAt: NOW }), NOW, 10)).toBeUndefined();
    expect(shutUntil(row({ remaining: 400, resetAt: NOW - MIN }), NOW, 10)).toBeUndefined();
  });

  it('puts a Retry-After before the reserve when both apply', () => {
    expect(shutUntil(row({ remaining: 0, resumeAt: NOW + MIN }), NOW, 10)).toEqual({ reason: 'rate-limited', resumeAt: NOW + MIN });
  });

  it('leaves the reserve to the setting: a lower reserve opens what a higher one shuts', () => {
    const low = row({ remaining: 400 });
    expect(shutUntil(low, NOW, 10)).toBeDefined();
    expect(shutUntil(low, NOW, 5)).toBeUndefined();
  });
});
