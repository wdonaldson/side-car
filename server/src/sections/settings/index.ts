// Public surface of `settings` (ADR-0006). Other sections import only from here, and read a setting only through
// `Settings.resolver` (the `prdash/no-raw-setting` ESLint rule).
export { createSettings, GLOBAL, SettingsError } from './domain/settings.js';
export type { OverrideView, ScopeTree, SettingChange, Settings, SettingsDeps, SettingsErrorCode } from './domain/settings.js';
export { createSettingsRegistry } from './domain/registry.js';
export { SETTING_OVERRIDE_SCHEMA } from './domain/store.js';
export type { OverrideRow, SettingsStore } from './domain/store.js';
export { createMemorySettingsStore } from './adapters/memory-store.js';
export { createKeyScopeTree } from './adapters/key-scope-tree.js';
export { createMemoryScopeTree } from './adapters/memory-scope-tree.js';
export { DAYS, activeMsBetween, describeWindow, isActive, nextChange } from './domain/active-window.js';
export type { Change, Day, Window } from './domain/active-window.js';
export { DEFAULT_ACTIVE_HOURS, DEFAULT_BUSINESS_HOURS, TIME_KEYS, createTimeModel, detectEnvironment, recordDetected, registerTimeSettings } from './domain/time.js';
export type { Detected, TimeModel } from './domain/time.js';
export { createBackgroundGate, createCatchUpTracker, createFakeGate } from './domain/gate.js';
export type { FakeGate } from './domain/gate.js';
export { registerExtension } from './domain/extension.js';
