export { BASELINE_SCHEMA, CSV_COLUMNS, DAY_MS, DEFAULTS, classifyOrigin, computeBaseline, coverageLine, metricKey, teamOf, toCsv } from './domain/baseline.js';
export type { BaselineConfig, BaselineInput, BaselineReport, Cell, Coverage, Origin, OriginRow, TeamConfig, TeamEntry } from './domain/baseline.js';
export { BENCHMARKS, BENCHMARK_SOURCE, bandFor, benchmarkFor } from './domain/benchmarks.js';
export type { Band, Benchmark } from './domain/benchmarks.js';
export type { Calendar, FactsQuery, FactsResult, Platform, PrFacts, PrState, ReviewFactsSource } from './domain/facts.js';
export { percentile, rate, spread } from './domain/stats.js';
export { createScenarioFactsSource } from './adapters/scenario-source.js';
