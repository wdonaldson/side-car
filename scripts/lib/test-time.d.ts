/** Windows runs these tests about three times slower than the other CI machines (#258). */
export declare const WIN32_TIME_SCALE = 3;
export declare function testTimeScale(env?: NodeJS.ProcessEnv, platform?: NodeJS.Platform): number;
/** Vitest's own defaults (5 s a test, 10 s a hook) stretched by `testTimeScale`. */
export declare function testTimeouts(scale?: number): {
    testTimeout: number;
    hookTimeout: number;
};
/** What the calibration work below takes on a quiet laptop, in milliseconds (the best of 15 runs). */
export declare const QUIET_CALIBRATION_MS = 17;
/** A runner is never judged more than this many times slower than a quiet laptop: a regression of that size still fails. */
export declare const MAX_RUNNER_SLOWNESS = 3;
/** The best of 15 runs of a fixed piece of work that is not the code under test: copy and sort 2000 records, as a list read does. */
export declare function measureCalibration(): number;
/**
 * How much slower than a quiet laptop this machine is right now (#683), for a timing budget that must hold on a busy runner: the
 * calibration work against its quiet time, never below 1 and never above {@link MAX_RUNNER_SLOWNESS}. A runner twice as slow gets twice
 * the budget; code that got twice as slow, or one that backtracks, on a quiet machine still fails, because the calibration does not run it.
 */
export declare function runnerSlowness(measure?: () => number): number;
