import { describe, expect, it } from 'vitest';
import { MAX_RUNNER_SLOWNESS, QUIET_CALIBRATION_MS, runnerSlowness } from '../src/testing.js';

// #683: the factor a timing test multiplies its limit by.

describe('runnerSlowness', () => {
  it('is 1 on a quiet machine, and never below 1 on a fast one', () => {
    expect(runnerSlowness(() => QUIET_CALIBRATION_MS)).toBe(1);
    expect(runnerSlowness(() => QUIET_CALIBRATION_MS / 4)).toBe(1);
  });

  it('is the ratio to the quiet time on a slow one, and stops at the cap', () => {
    expect(runnerSlowness(() => QUIET_CALIBRATION_MS * 2)).toBeCloseTo(2);
    expect(runnerSlowness(() => QUIET_CALIBRATION_MS * 100)).toBe(MAX_RUNNER_SLOWNESS);
  });

  it('measures the real calibration work, between 1 and the cap', () => {
    const s = runnerSlowness();
    expect(s).toBeGreaterThanOrEqual(1);
    expect(s).toBeLessThanOrEqual(MAX_RUNNER_SLOWNESS);
  });
});
