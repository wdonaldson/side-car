// Public surface of `activity` (ADR-0017). Other sections import only from here.
export { createActivity, defaultWhy, summarize } from './domain/activity.js';
export type { Activity, ActivityDeps, RunActivity, SyncActivity } from './domain/activity.js';
export { ACTIVITY_COLUMNS, ACTIVITY_SCHEMA } from './domain/store.js';
export type { ActivityFilter, ActivityRow, ActivityStore } from './domain/store.js';
export { createMemoryActivityStore } from './adapters/memory-store.js';
export { DiagnosticsSecretError, assertNoSecrets, buildDiagnosticsBundle, createPseudonymizer } from './diagnostics.js';
export type { DiagnosticsInput, DiagnosticsResult, Names, SettingValue } from './diagnostics.js';
