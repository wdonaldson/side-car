import { describe, expect, it } from 'vitest';
import { BUDGET_MS, CEILING_MS, builtinCriteria, runBenchmark } from '../bench/run.js';
import { measure, median } from '../bench/harness.js';
import { syntheticSnapshots } from '../bench/synthetic.js';
import { FACT_CATALOGUE } from './internal.js';

// F17 T007 (AC-F17-5.3): the benchmark's own harness measures what it says; the proof that the budget holds is `npm run bench:criteria`.

describe('the harness', () => {
  it('takes the median, not the mean, of the runs', () => {
    expect(median([5, 1, 100])).toBe(5);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(() => median([])).toThrow();
  });

  it('measures a known loop: a clock that advances 4 ms per run gives 4 ms for every run', () => {
    let now = 0;
    let calls = 0;
    const clock = (): number => now;
    const m = measure(() => { calls++; now += 4; }, { runs: 20, warmup: 3, clock });
    expect(calls).toBe(23);
    expect(m.runsMs).toEqual(Array.from({ length: 20 }, () => 4));
    expect([m.medianMs, m.minMs, m.maxMs]).toEqual([4, 4, 4]);
  });

  it('is not moved by one slow run among twenty', () => {
    const costs = [...Array.from({ length: 19 }, () => 2), 500];
    let now = 0;
    let i = -3; // the warmup runs
    const m = measure(() => { now += i >= 0 ? (costs[i] as number) : 1; i++; }, { runs: 20, warmup: 3, clock: () => now });
    expect(m.medianMs).toBe(2);
    expect(m.maxMs).toBe(500);
  });

  it('refuses no runs', () => {
    expect(() => measure(() => undefined, { runs: 0 })).toThrow(/runs/);
  });
});

describe('the synthetic PRs', () => {
  const a = syntheticSnapshots(500, FACT_CATALOGUE);

  it('are the same on every run, 500 of them, on both platforms', () => {
    const b = syntheticSnapshots(500, FACT_CATALOGUE);
    expect(a).toHaveLength(500);
    expect(a.map((s) => s.get('platform'))).toEqual(b.map((s) => s.get('platform')));
    expect(a.map((s) => s.get('size.linesChanged'))).toEqual(b.map((s) => s.get('size.linesChanged')));
    expect(new Set(a.map((s) => s.get('platform')))).toEqual(new Set(['github', 'ado']));
  });

  it('hold files and some unknown facts, and the platform lacks what it lacks', () => {
    expect(a.every((s) => Array.isArray(s.get('files')) && (s.get('files') as unknown[]).length >= 1)).toBe(true);
    expect(a.some((s) => s.get('size.linesChanged') === 'unknown')).toBe(true);
    expect(a.filter((s) => s.get('platform') === 'github').every((s) => s.get('workItem.priority') === 'unknown')).toBe(true);
  });
});

describe('the benchmark', () => {
  it('evaluates every criterion of the built-in pack over every PR, and reports what it measured', () => {
    const r = runBenchmark({ prs: 60, runs: 3 });
    expect(r.criteria).toBe(builtinCriteria().length);
    expect(r.evaluations).toBe(60 * r.criteria);
    expect(r.runsMs).toHaveLength(3);
    expect(r.matched).toBeGreaterThan(0);
    expect(r.matched).toBeLessThan(r.evaluations);
    expect(r.budgetMs).toBe(BUDGET_MS);
  });

  it('keeps the ceiling at a third of the budget or less, so a slower machine still has headroom', () => {
    expect(CEILING_MS * 3).toBeLessThanOrEqual(BUDGET_MS);
  });

  it('fails when the median is above the ceiling', () => {
    expect(runBenchmark({ prs: 20, runs: 3, ceilingMs: 0 }).ok).toBe(false);
    expect(runBenchmark({ prs: 20, runs: 3, ceilingMs: 10_000 }).ok).toBe(true);
  });
});
