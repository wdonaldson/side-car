// Public surface of `ranking` (ADR-0006). Other sections import only from here.
export { DEFAULT_P75_HOURS, DEFAULT_WEIGHTS, RANKING_KEYS, readRankingSettings, registerRankingSettings } from './domain/weights.js';
export type { RankingSettings, RankingWeights } from './domain/weights.js';
