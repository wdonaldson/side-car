// The public surface of `storage` for sqlite-settings-store (ADR-0025: one file per feature; `../index.ts` is generated from this folder).
export { createSqliteSettingsStore, createSqliteSettingsTx } from '../adapters/sqlite-settings-store.js';
