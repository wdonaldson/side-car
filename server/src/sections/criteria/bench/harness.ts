// The measuring part of the criteria benchmark (F17 T007). Kept apart from what is measured so a test can show it measures a
// known loop: `measure` takes the clock as a parameter, and the median of the runs, not the mean, is what the ceiling is held to
// (one slow run on a busy machine must not fail the build; a regression moves the median).

export interface Measurement {
  runsMs: number[];
  medianMs: number;
  minMs: number;
  maxMs: number;
}

export const median = (xs: readonly number[]): number => {
  if (xs.length === 0) throw new Error('median of nothing');
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
};

export interface MeasureOptions {
  runs?: number;
  /** Runs before the measured ones, so the code is compiled by the JIT and caches are warm. */
  warmup?: number;
  /** Milliseconds, monotonic. Defaults to `performance.now`. */
  clock?: () => number;
}

export function measure(work: () => void, opts: MeasureOptions = {}): Measurement {
  const { runs = 20, warmup = 3, clock = (): number => performance.now() } = opts;
  if (!Number.isInteger(runs) || runs < 1) throw new Error('runs must be a whole number from 1');
  for (let i = 0; i < warmup; i++) work();
  const runsMs: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = clock();
    work();
    runsMs.push(clock() - start);
  }
  return { runsMs, medianMs: median(runsMs), minMs: Math.min(...runsMs), maxMs: Math.max(...runsMs) };
}
