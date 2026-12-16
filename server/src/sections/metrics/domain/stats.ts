/** Nearest-rank percentiles: the smallest value with at least p percent of the sample at or below it. Deterministic, no interpolation. */
export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return Number.NaN;
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1] as number;
}

const r2 = (n: number): number => Math.round(n * 100) / 100;

export interface Spread { n: number; p50: number; p75: number; p90: number; mean: number }

export function spread(values: readonly number[]): Spread {
  const sorted = [...values].sort((a, b) => a - b);
  const mean = sorted.length === 0 ? 0 : sorted.reduce((a, b) => a + b, 0) / sorted.length;
  return { n: sorted.length, p50: r2(percentile(sorted, 50)), p75: r2(percentile(sorted, 75)), p90: r2(percentile(sorted, 90)), mean: r2(mean) };
}

export const rate = (hits: number, n: number): { n: number; rate: number } => ({ n, rate: n === 0 ? 0 : Math.round((hits / n) * 10_000) / 10_000 });
