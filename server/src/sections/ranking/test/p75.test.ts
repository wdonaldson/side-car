import type { QueueItem } from '@prdash/shared';
import { describe, expect, it } from 'vitest';
import { DEFAULT_P75_HOURS, DEFAULT_WEIGHTS } from '../domain/weights.js';
import { byRank } from '../domain/queue.js';
import { heldTo, withHeldTo } from '../domain/p75.js';
import { score, type ScoreInputs } from '../domain/score.js';

// The two rules that had no AC id (F02 T009): ties sort by the longer wait, then the lower number (AC-F02-1.4); a team with
// no p75, or a PR in no team, is held to the Global default and the breakdown says so (AC-F02-2.4). Fictional PRs.

describe('[AC-F02-2.4] the p75 a PR is held to', () => {
  it('is the team\'s own p75 when the team has one', () => {
    expect(heldTo(18, DEFAULT_P75_HOURS)).toEqual({ hours: 18, from: 'team' });
  });

  it('is the Global default for a team with no p75 yet, and for a PR in no team', () => {
    expect(heldTo(undefined, 24)).toEqual({ hours: 24, from: 'default' });
    expect(heldTo(null, 24)).toEqual({ hours: 24, from: 'default' });
  });

  it('follows the setting when it is changed, and ignores a p75 that is not a positive number', () => {
    expect(heldTo(undefined, 36)).toEqual({ hours: 36, from: 'default' });
    expect(heldTo(0, 24)).toEqual({ hours: 24, from: 'default' });
    expect(heldTo(Number.NaN, 24)).toEqual({ hours: 24, from: 'default' });
    expect(heldTo(-3, 24)).toEqual({ hours: 24, from: 'default' });
  });

  it('puts it on the PR, and the breakdown says "the default" when the PR is held to it', () => {
    const base = { waitHours: 30 } as const;
    const inputs = (team: number | undefined): ScoreInputs => ({
      ...base,
      ...withHeldTo(team, 24),
      stackedBehind: 0,
      requiredReviewer: false,
      repliesWaiting: 0,
      checks: 'pass',
      size: { added: 1, deleted: 1, budget: 1000 },
      author: { kind: 'human', name: 'Riley Quinn' },
      ai: { state: 'not-run' },
      newCommits: 0,
    });
    const own = score(inputs(18), DEFAULT_WEIGHTS).factors.find((f) => f.signal === 'age');
    expect(own?.label).toBe('Past p75 wait (30h vs 18h)');
    const held = score(inputs(undefined), DEFAULT_WEIGHTS).factors.find((f) => f.signal === 'age');
    expect(held?.label).toBe('Past p75 wait (30h vs the default 24h)');
  });
});

describe('[AC-F02-1.4] ties', () => {
  const pr = (prKey: string, number: number, waitHours: number): QueueItem => ({ score: 40, waitHours, number, prKey }) as QueueItem;

  it('go to the PR that has waited longer, then to the lower number', () => {
    const rows = [pr('a', 9, 5), pr('b', 8, 9), pr('c', 3, 9), pr('d', 1, 1)];
    expect([...rows].sort(byRank).map((r) => r.prKey)).toEqual(['c', 'b', 'a', 'd']);
  });

  it('are in the same order on every render, whatever order they arrive in', () => {
    const rows = [pr('a', 9, 5), pr('b', 8, 9), pr('c', 3, 9), pr('d', 1, 1), pr('e', 3, 9)];
    const want = [...rows].sort(byRank).map((r) => r.prKey);
    for (const shuffled of [[...rows].reverse(), [rows[2], rows[4], rows[0], rows[3], rows[1]] as QueueItem[]]) {
      expect(shuffled.sort(byRank).map((r) => r.prKey)).toEqual(want);
    }
  });
});
