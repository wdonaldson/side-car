// Public surface of `ranking` (ADR-0006). Other sections import only from here.
export { DEFAULT_P75_HOURS, DEFAULT_WEIGHTS, RANKING_KEYS, readRankingSettings, registerRankingSettings } from './domain/weights.js';
export type { RankingSettings, RankingWeights } from './domain/weights.js';
export { DEFAULT_PAGE, DEFAULT_VIEW, MAX_PAGE, VIEW_DEFS, byRank, createQueue, matchesText, selectQueue, toItem } from './domain/queue.js';
export type { Queue, QueueReadPort, QueueRecord } from './domain/queue.js';
export { queueHandlers } from './handlers.js';
export type { QueueHandlerDeps } from './handlers.js';
export { SIGNALS, inputsOf, rescore, score, toQueueFactors } from './domain/score.js';
export type { ScoreExtras, ScoreFactor, ScoreInputs, Scored } from './domain/score.js';
export { DEV_QUEUE_PRINCIPAL, createFixtureQueuePort } from './adapters/fixture-queue.js';
