import { describe, expect, it } from 'vitest';
import { WIN32_TIME_SCALE, testTimeScale, testTimeouts } from '../lib/test-time.js';

describe('the test time scale (#258)', () => {
  it('is 1 on Linux and macOS and the Windows factor on Windows', () => {
    expect(testTimeScale({}, 'linux')).toBe(1);
    expect(testTimeScale({}, 'darwin')).toBe(1);
    expect(testTimeScale({}, 'win32')).toBe(WIN32_TIME_SCALE);
  });

  it('multiplies by PRDASH_TEST_TIME_SCALE and ignores a value that is not a positive number', () => {
    expect(testTimeScale({ PRDASH_TEST_TIME_SCALE: '2' }, 'linux')).toBe(2);
    expect(testTimeScale({ PRDASH_TEST_TIME_SCALE: '2' }, 'win32')).toBe(2 * WIN32_TIME_SCALE);
    for (const bad of ['', 'abc', '0', '-3', 'Infinity']) expect(testTimeScale({ PRDASH_TEST_TIME_SCALE: bad }, 'linux')).toBe(1);
  });

  it('keeps Vitest\'s defaults at scale 1 and stretches both timeouts together', () => {
    expect(testTimeouts(1)).toEqual({ testTimeout: 5_000, hookTimeout: 10_000 });
    expect(testTimeouts(3)).toEqual({ testTimeout: 15_000, hookTimeout: 30_000 });
  });
});
