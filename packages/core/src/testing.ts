/**
 * Test-only helpers, at `@prdash/core/testing`: not part of the package's runtime exports, and kept out of anything that ships by the
 * `test-helpers-only-in-tests` dependency rule.
 *
 * How slow this machine is right now, for a timing budget that must hold on a busy runner (#683). A test that times code against a
 * limit multiplies the limit by `runnerSlowness()`, so a loaded CI runner does not fail it, while code that got slower, or a pattern
 * that backtracks, still does: the calibration is a fixed piece of work that is not the code under test, so it cannot hide a regression.
 */

/** What the calibration work takes on a quiet laptop, in milliseconds (the best of 15 runs). */
export const QUIET_CALIBRATION_MS = 17;
/** A runner is never judged more than this many times slower than a quiet laptop, so a regression of that size still fails. */
export const MAX_RUNNER_SLOWNESS = 3;

/** The best of 15 runs of a fixed piece of work: copy and sort 2000 records, as a list read does. */
export function measureCalibration(): number {
  const records = Array.from({ length: 2000 }, (_, i) => ({ id: i, title: `Change ${i}: handle the retry`, tags: ['a', 'b', 'c'], score: (i * 7919) % 1000 }));
  let best = Number.POSITIVE_INFINITY;
  for (let run = 0; run < 15; run += 1) {
    const t = performance.now();
    for (let k = 0; k < 20; k += 1) (JSON.parse(JSON.stringify(records)) as typeof records).sort((a, b) => b.score - a.score || a.id - b.id);
    best = Math.min(best, performance.now() - t);
  }
  return best;
}

/**
 * The calibration against its quiet time, never below 1 and never above {@link MAX_RUNNER_SLOWNESS}. A runner twice as slow gets twice
 * the budget; `measure` is for the test of this function.
 */
export function runnerSlowness(measure: () => number = measureCalibration): number {
  return Math.min(MAX_RUNNER_SLOWNESS, Math.max(1, measure() / QUIET_CALIBRATION_MS));
}
