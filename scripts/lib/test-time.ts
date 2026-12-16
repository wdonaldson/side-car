// How much longer than a quiet Linux or macOS machine a test may take (#258). Windows runners are slower at what the
// storage and service tests do (SQLite files, temp directories, git), so a fixed 5 s ceiling fails healthy tests there.
// `PRDASH_TEST_TIME_SCALE` multiplies on top, for any slow machine; the PM2 waits (#215) read the same variable.

/** Windows runs these tests about three times slower than the other CI machines (#258). */
export const WIN32_TIME_SCALE = 3;

export function testTimeScale(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): number {
  const fromEnv = Number(env['PRDASH_TEST_TIME_SCALE']);
  return (platform === 'win32' ? WIN32_TIME_SCALE : 1) * (Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : 1);
}

/** Vitest's own defaults (5 s a test, 10 s a hook) stretched by `testTimeScale`. */
export function testTimeouts(scale: number = testTimeScale()): { testTimeout: number; hookTimeout: number } {
  return { testTimeout: Math.round(5_000 * scale), hookTimeout: Math.round(10_000 * scale) };
}
