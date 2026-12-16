// Public surface of `activity` (ADR-0017). Other sections import only from here.
export { createActivity, defaultWhy, summarize } from './domain/activity.js';
export type { Activity, ActivityDeps, RunActivity, SyncActivity } from './domain/activity.js';
export { ACTIVITY_RETENTION_KEY, DEFAULT_RETENTION_DAYS, POST_RETENTION_DAYS, pruneActivity, registerActivitySettings, retentionCutoffs } from './domain/retention.js';
export type { PruneDeps } from './domain/retention.js';
export { ACTIVITY_COLUMNS, ACTIVITY_SCHEMA } from './domain/store.js';
export type { ActivityCutoffs, ActivityFilter, ActivityRow, ActivityStore } from './domain/store.js';
export { createMemoryActivityStore } from './adapters/memory-store.js';
export { DiagnosticsSecretError, assertNoSecrets, buildDiagnosticsBundle, createPseudonymizer } from './diagnostics.js';
export type { DiagnosticsInput, DiagnosticsResult, Names, SettingValue } from './diagnostics.js';
export { CLOSED_PR_COLUMNS, CLOSED_PR_SCHEMA } from './history/domain/closed-pr.js';
export type { ClosedPrRow, ClosedPrStore } from './history/domain/closed-pr.js';
export { createMemoryClosedPrStore } from './history/adapters/memory-closed-pr-store.js';
export { DEFAULT_HISTORY_RETENTION_DAYS, createHistory, noLocalInteractions, outcomeOf } from './history/domain/history.js';
export type { History, HistoryDeps, HistoryFilter, HistoryPage, LocalInteraction, LocalInteractionSource } from './history/domain/history.js';
export { historyHandlers } from './history/handlers.js';
export type { HistoryHandlerDeps } from './history/handlers.js';
export { DEV_PRINCIPAL, createDevHistory } from './history/dev-fixture.js';
