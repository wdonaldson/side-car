// Contract test kits for RankingSignal and FocusReason (ADR-0013). Run each against every implementation. They import vitest,
// so only test files import them: reachable as `@prdash/contracts/kits/ranking-and-focus`, never from the barrel.

import { describe, expect, it } from 'vitest';
import type { FactSnapshot } from './criteria.js';
import { focusApplyProblems, rankingScoreProblems } from './extension-shapes.kit.js';
import { expectNoProblems, expectRegistersAtHostVersion } from './kit-support.js';
import { FOCUS_REASON_CONTRACT_VERSION, RANKING_SIGNAL_CONTRACT_VERSION, type FocusReason, type MatchedCriterion, type RankingSignal } from './ranking-and-focus.js';

export interface SignalUnderTest {
  signal: RankingSignal;
  /** PRs to score: include one the signal fires on and one it does not. The kit scores each. */
  snapshots: readonly FactSnapshot[];
}
export interface ReasonUnderTest {
  reason: FocusReason;
  snapshots: readonly FactSnapshot[];
  /** The criteria the host would pass. Default: one, named after the reason's section. */
  matched?: readonly MatchedCriterion[];
}

export function rankingSignalContract(name: string, factory: () => SignalUnderTest | Promise<SignalUnderTest>): void {
  describe(`RankingSignal contract: ${name}`, () => {
    it('registers at the host contract version and says whether it uses AI', async () => {
      const { signal } = await factory();
      expectRegistersAtHostVersion(signal, 'ranking-signal', RANKING_SIGNAL_CONTRACT_VERSION);
      expect(typeof signal.usesAi).toBe('boolean');
    });

    it('scores each PR with null, or finite points and a reason; an AI signal only raises', async () => {
      const { signal, snapshots } = await factory();
      expect(snapshots.length, 'the factory must supply snapshots to score').toBeGreaterThan(0);
      for (const s of snapshots) expectNoProblems(rankingScoreProblems(signal.score(s), signal.usesAi));
    });

    it('gives the same answer for the same PR twice, and does not throw on a fact it cannot see', async () => {
      const { signal, snapshots } = await factory();
      for (const s of snapshots) expect(signal.score(s)).toEqual(signal.score(s));
      const first = snapshots[0];
      if (first === undefined) throw new Error('the factory must supply snapshots');
      const blind: FactSnapshot = { ...first, get: () => 'unknown' };
      expectNoProblems(rankingScoreProblems(signal.score(blind), signal.usesAi));
    });
  });
}

const defaultMatched = (r: FocusReason): readonly MatchedCriterion[] => [{ id: `view.${r.section}.any`, version: 1, label: r.id }];

export function focusReasonContract(name: string, factory: () => ReasonUnderTest | Promise<ReasonUnderTest>): void {
  describe(`FocusReason contract: ${name}`, () => {
    it('registers at the host contract version, has an order from 1 to 5 and names a focus.<id> section', async () => {
      const { reason } = await factory();
      expectRegistersAtHostVersion(reason, 'focus-reason', FOCUS_REASON_CONTRACT_VERSION);
      expect([1, 2, 3, 4, 5]).toContain(reason.order);
      expect(reason.section).toMatch(/^focus\.[a-z][a-z0-9-]*$/);
    });

    it('applies to each PR with null, or a reason and the card line', async () => {
      const { reason, snapshots, matched } = await factory();
      expect(snapshots.length, 'the factory must supply snapshots').toBeGreaterThan(0);
      for (const s of snapshots) expectNoProblems(focusApplyProblems(reason.applies(s, matched ?? defaultMatched(reason))));
    });

    it('gives the same answer for the same PR twice, and does not throw on a fact it cannot see', async () => {
      const { reason, snapshots, matched } = await factory();
      const m = matched ?? defaultMatched(reason);
      for (const s of snapshots) expect(reason.applies(s, m)).toEqual(reason.applies(s, m));
      const first = snapshots[0];
      if (first === undefined) throw new Error('the factory must supply snapshots');
      const blind: FactSnapshot = { ...first, get: () => 'unknown' };
      expectNoProblems(focusApplyProblems(reason.applies(blind, m)));
    });
  });
}
