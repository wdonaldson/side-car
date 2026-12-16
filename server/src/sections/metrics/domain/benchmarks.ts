/**
 * The published reference bands the baseline is shown beside (docs/research/review-benchmarks.md section 1; a test keeps
 * the two in step). LinearB's 2026 report bands each organization's p75: elite is the top 10%, good the top 30%, fair the
 * top 60%, needs focus the bottom 40%. The doc gives whole-hour ranges, so a value is elite below `elite`, good below
 * `good`, fair up to and including `fair`, and needs focus above. Hours are wall-clock. Reference points, not targets.
 */
export interface Benchmark {
  metric: string;
  stat: 'p75';
  unit: 'h' | 'lines';
  elite: number;
  good: number;
  fair: number;
  /** The bands as the doc writes them. */
  text: { elite: string; good: string; fair: string; needsFocus: string };
  source: string;
}

export const BENCHMARK_SOURCE = 'LinearB 2026';

export const BENCHMARKS: readonly Benchmark[] = [
  { metric: 'pickup_h_wall', stat: 'p75', unit: 'h', elite: 1, good: 5, fair: 16, text: { elite: '<1', good: '1-4', fair: '5-16', needsFocus: '>16' }, source: BENCHMARK_SOURCE },
  { metric: 'review_h_wall', stat: 'p75', unit: 'h', elite: 3, good: 15, fair: 24, text: { elite: '<3', good: '3-14', fair: '15-24', needsFocus: '>24' }, source: BENCHMARK_SOURCE },
  { metric: 'approve_h_wall', stat: 'p75', unit: 'h', elite: 10, good: 23, fair: 42, text: { elite: '<10', good: '10-22', fair: '23-42', needsFocus: '>42' }, source: BENCHMARK_SOURCE },
  { metric: 'merge_h_wall', stat: 'p75', unit: 'h', elite: 1, good: 4, fair: 16, text: { elite: '<1', good: '1-3', fair: '4-16', needsFocus: '>16' }, source: BENCHMARK_SOURCE },
  { metric: 'size_lines', stat: 'p75', unit: 'lines', elite: 100, good: 156, fair: 228, text: { elite: '<100', good: '100-155', fair: '156-228', needsFocus: '>228' }, source: BENCHMARK_SOURCE },
];

export type Band = 'elite' | 'good' | 'fair' | 'needs_focus';

export const benchmarkFor = (metric: string): Benchmark | undefined => BENCHMARKS.find((b) => b.metric === metric);

export function bandFor(b: Benchmark, value: number): Band {
  if (value < b.elite) return 'elite';
  if (value < b.good) return 'good';
  if (value <= b.fair) return 'fair';
  return 'needs_focus';
}
