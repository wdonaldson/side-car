import { describe, expect, it } from 'vitest';
import { DEFAULT_WEIGHTS, type RankingWeights } from '../domain/weights.js';
import { SIGNALS, score, toQueueFactors, type ScoreInputs } from '../domain/score.js';

// The scorer (F02 T006, AC-F02-2.1): a pure function, `score` defined as the sum of its factors. Fictional PRs.

const base = (over: Partial<ScoreInputs> = {}): ScoreInputs => ({
  waitHours: 5,
  p75Hours: 24,
  p75From: 'team',
  stackedBehind: 0,
  requiredReviewer: false,
  repliesWaiting: 0,
  checks: 'pass',
  size: { added: 40, deleted: 10, budget: 1000 },
  author: { kind: 'human', name: 'Riley Quinn' },
  ai: { state: 'not-run' },
  newCommits: 0,
  ...over,
});
const W = DEFAULT_WEIGHTS;
const zero = (): RankingWeights => Object.fromEntries(Object.keys(W).map((k) => [k, 0])) as unknown as RankingWeights;
const pointsOf = (inputs: ScoreInputs, weights: RankingWeights, signal: string): number | undefined => score(inputs, weights).factors.find((f) => f.signal === signal)?.points;

describe('the nine signals', () => {
  it('names the nine signals of the settings, one factor each at most', () => {
    expect([...SIGNALS].sort()).toEqual(Object.keys(W).sort());
  });

  it('age: nothing until the wait is past the p75, then the weight times how many p75s it has waited (up to two)', () => {
    expect(pointsOf(base({ waitHours: 24 }), W, 'age')).toBeUndefined();
    expect(pointsOf(base({ waitHours: 30, p75Hours: 20 }), W, 'age')).toBe(45);
    expect(pointsOf(base({ waitHours: 400, p75Hours: 20 }), W, 'age')).toBe(60);
  });

  it('blocking: the weight for each PR stacked on this one, up to three', () => {
    expect(pointsOf(base(), W, 'blocking')).toBeUndefined();
    expect(pointsOf(base({ stackedBehind: 1 }), W, 'blocking')).toBe(W.blocking);
    expect(pointsOf(base({ stackedBehind: 9 }), W, 'blocking')).toBe(3 * W.blocking);
  });

  it('required reviewer: the weight when the user is a required reviewer or a code owner', () => {
    expect(pointsOf(base({ requiredReviewer: true }), W, 'requiredReviewer')).toBe(W.requiredReviewer);
    expect(pointsOf(base(), W, 'requiredReviewer')).toBeUndefined();
  });

  it('replies waiting: the weight per thread waiting on the user, up to two', () => {
    expect(pointsOf(base({ repliesWaiting: 1 }), W, 'repliesWaiting')).toBe(W.repliesWaiting);
    expect(pointsOf(base({ repliesWaiting: 5 }), W, 'repliesWaiting')).toBe(2 * W.repliesWaiting);
  });

  it('checks: green adds the weight, running takes it away, failing takes four times as much', () => {
    expect(pointsOf(base({ checks: 'pass' }), W, 'checks')).toBe(W.checks);
    expect(pointsOf(base({ checks: 'running' }), W, 'checks')).toBe(-W.checks);
    expect(pointsOf(base({ checks: 'fail' }), W, 'checks')).toBe(-4 * W.checks);
  });

  it('size penalty: the weight is taken away only above the size budget', () => {
    expect(pointsOf(base({ size: { added: 500, deleted: 500, budget: 1000 } }), W, 'sizePenalty')).toBeUndefined();
    expect(pointsOf(base({ size: { added: 900, deleted: 101, budget: 1000 } }), W, 'sizePenalty')).toBe(-W.sizePenalty);
  });

  it('unowned agent: the weight for an agent PR with no directing human, never for a human or an owned agent', () => {
    expect(pointsOf(base({ author: { kind: 'agent', agent: 'build-bot' } }), W, 'unownedAgent')).toBe(W.unownedAgent);
    expect(pointsOf(base({ author: { kind: 'agent', agent: 'build-bot', directedBy: 'Riley Quinn' } }), W, 'unownedAgent')).toBeUndefined();
    expect(pointsOf(base(), W, 'unownedAgent')).toBeUndefined();
  });

  it('AI: findings add by their worst severity; no findings, not run and skipped add nothing', () => {
    const f = (high: number, medium: number, low: number) => base({ ai: { state: 'findings', high, medium, low, raised: false } });
    expect(pointsOf(f(1, 0, 0), W, 'ai')).toBe(W.ai);
    expect(pointsOf(f(0, 2, 5), W, 'ai')).toBe(Math.round(0.6 * W.ai));
    expect(pointsOf(f(0, 0, 1), W, 'ai')).toBe(Math.round(0.3 * W.ai));
    expect(pointsOf(base({ ai: { state: 'none' } }), W, 'ai')).toBeUndefined();
    expect(pointsOf(base({ ai: { state: 'not-run' } }), W, 'ai')).toBeUndefined();
    expect(pointsOf(base({ ai: { state: 'skipped', reason: 'over the size budget' } }), W, 'ai')).toBeUndefined();
  });

  it('new commits: the weight when there are commits since the user reviewed', () => {
    expect(pointsOf(base({ newCommits: 2 }), W, 'newCommits')).toBe(W.newCommits);
    expect(pointsOf(base(), W, 'newCommits')).toBeUndefined();
  });
});

describe('score and factors', () => {
  const busy = base({
    waitHours: 31,
    p75Hours: 18,
    stackedBehind: 1,
    requiredReviewer: true,
    repliesWaiting: 1,
    checks: 'pass',
    author: { kind: 'agent', agent: 'build-bot', directedBy: 'Riley Quinn' },
    ai: { state: 'findings', high: 1, medium: 2, low: 4, raised: true },
    newCommits: 3,
  });

  it('@AC-F02-2.1 a busy PR lists every signal that contributed with its points, in the order of the signals', () => {
    expect(score(busy, W)).toMatchInlineSnapshot(`
      {
        "factors": [
          {
            "label": "Past p75 wait (31h vs 18h)",
            "points": 52,
            "signal": "age",
          },
          {
            "label": "Blocks 1 stacked PR",
            "points": 18,
            "signal": "blocking",
          },
          {
            "label": "You are a required reviewer or code owner",
            "points": 14,
            "signal": "requiredReviewer",
          },
          {
            "label": "1 reply waiting on you",
            "points": 12,
            "signal": "repliesWaiting",
          },
          {
            "label": "Checks green",
            "points": 5,
            "signal": "checks",
          },
          {
            "label": "AI: 1 high-severity finding",
            "points": 15,
            "signal": "ai",
          },
          {
            "label": "New commits since you reviewed",
            "points": 26,
            "signal": "newCommits",
          },
        ],
        "score": 142,
      }
    `);
  });

  it('@AC-F02-2.1 the score is the sum of the factors, for a spread of PRs and random weights', () => {
    let seed = 20261216;
    const rand = (): number => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)] as T;
    for (let i = 0; i < 500; i++) {
      const weights = Object.fromEntries(Object.keys(W).map((k) => [k, Math.round(rand() * 80 * 10) / 10])) as unknown as RankingWeights;
      const inputs = base({
        waitHours: rand() * 200,
        p75Hours: 1 + rand() * 48,
        p75From: pick(['team', 'default'] as const),
        stackedBehind: Math.floor(rand() * 6),
        requiredReviewer: rand() < 0.5,
        repliesWaiting: Math.floor(rand() * 5),
        checks: pick(['pass', 'fail', 'running'] as const),
        size: { added: Math.floor(rand() * 3000), deleted: Math.floor(rand() * 3000), budget: 1000 },
        author: pick([{ kind: 'human', name: 'Riley Quinn' }, { kind: 'agent', agent: 'bot' }, { kind: 'agent', agent: 'bot', directedBy: 'Sam Rivera' }] as const),
        ai: pick([{ state: 'none' }, { state: 'not-run' }, { state: 'skipped', reason: 'x' }, { state: 'findings', high: Math.floor(rand() * 3), medium: Math.floor(rand() * 3), low: Math.floor(rand() * 3), raised: rand() < 0.5 }] as const),
        newCommits: Math.floor(rand() * 4),
      });
      const result = score(inputs, weights);
      expect(result.factors.reduce((sum, f) => sum + f.points, 0)).toBe(result.score);
      expect(result.factors.every((f) => Number.isInteger(f.points) && f.points !== 0)).toBe(true);
      expect(new Set(result.factors.map((f) => f.signal)).size).toBe(result.factors.length);
    }
  });

  it('a PR nothing applies to scores zero with no factors; a weight of 0 switches its signal off', () => {
    expect(score(base({ checks: 'running', size: { added: 0, deleted: 0, budget: 1 } }), zero())).toEqual({ score: 0, factors: [] });
    expect(pointsOf(busy, { ...W, newCommits: 0 }, 'newCommits')).toBeUndefined();
  });

  it('the score may be negative: a failing, oversized PR sinks below zero and says why', () => {
    const r = score(base({ checks: 'fail', size: { added: 5000, deleted: 0, budget: 1000 } }), W);
    expect(r.score).toBe(-4 * W.checks - W.sizePenalty);
    expect(r.factors.map((f) => f.label)).toEqual(['Failing checks: not reviewable yet', 'Over the size budget (5,000 lines)']);
  });

  it('is pure: the same inputs and weights give the same answer, and inputs are not changed', () => {
    const copy = structuredClone(busy);
    expect(score(busy, W)).toEqual(score(busy, W));
    expect(busy).toEqual(copy);
  });

  it('changing a weight changes the points and the score, and nothing else', () => {
    const before = score(busy, W);
    const after = score(busy, { ...W, blocking: W.blocking * 2 });
    expect(after.score - before.score).toBe(W.blocking);
    expect(after.factors.filter((f) => f.signal !== 'blocking')).toEqual(before.factors.filter((f) => f.signal !== 'blocking'));
  });

  it('gives a client its factors as label and points only', () => {
    expect(toQueueFactors(score(busy, W).factors)[0]).toEqual({ label: 'Past p75 wait (31h vs 18h)', points: 52 });
  });
});

describe('what is unknown (F02 plan D5a)', () => {
  const unknown = base({ repliesWaiting: 'unknown', newCommits: 'unknown', checks: 'unknown', author: { kind: 'agent', agent: 'build-bot', ownerUnknown: true } });

  it('adds no points for an unknown input, and one row of zero points says which', () => {
    const r = score(unknown, W);
    expect(r.score).toBe(0);
    expect(r.factors).toEqual([{ signal: 'unknown', label: 'Not scored, unknown: replies waiting on you, commits since you reviewed, checks (which are required is not known), who directs the agent', points: 0 }]);
  });

  it('is not a good state: unknown replies and new commits score nothing even at the highest weights, and no checks is neither green nor failing', () => {
    const big = Object.fromEntries(Object.keys(W).map((k) => [k, 1000])) as unknown as RankingWeights;
    expect(score(unknown, big).score).toBe(0);
  });

  it('a known value is scored as before, and the row is absent', () => {
    expect(score(base({ repliesWaiting: 2, newCommits: 1 }), W).factors.map((f) => f.signal)).toEqual(['repliesWaiting', 'checks', 'newCommits']);
  });

  it('@AC-F02-2.1 a size that is not known (no line counts on the platform) is never over the budget: no points, and the row says so', () => {
    const noCounts = base({ size: { added: 'unknown', deleted: 'unknown', budget: 1 } });
    expect(pointsOf(noCounts, W, 'sizePenalty')).toBeUndefined();
    const row = score(noCounts, W).factors.find((f) => f.signal === 'unknown');
    expect(row?.label).toContain('size (this platform gives no line counts)');
    expect(row?.points).toBe(0);
    // The same budget with counts that are known and over it does cost points.
    expect(pointsOf(base({ size: { added: 5, deleted: 5, budget: 1 } }), W, 'sizePenalty')).toBe(-W.sizePenalty);
  });

  it('an agent with no known owner is not unowned; one with none is', () => {
    expect(pointsOf(base({ author: { kind: 'agent', agent: 'bot', ownerUnknown: true } }), W, 'unownedAgent')).toBeUndefined();
    expect(pointsOf(base({ author: { kind: 'agent', agent: 'bot' } }), W, 'unownedAgent')).toBe(W.unownedAgent);
  });
});
