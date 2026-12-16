// Public surface of `sync` (tier 3, ADR-0011). Other sections import only from here. The section keeps the PR cache fresh:
// sources, polling, change events, rate budgets and exclusions. Today: its settings keys.
export { SYNC_DEFAULTS, SYNC_KEYS, registerSyncSettings } from './domain/settings.js';
