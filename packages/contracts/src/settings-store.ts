// The persistence port for settings overrides (ADR-0006, ADR-0010). Types only. It lives here, not in `settings`, so the
// SQLite adapter in `storage` (tier 1) can implement it without importing another section.

import type { ScopeLevel } from './settings.js';

export const SETTINGS_STORE_CONTRACT_VERSION = '1.0.0';

/** One row of `setting_override`: a value set at one scope. `itemId` is '' for a plain key, the item's id for a merge-by-id collection. */
export interface OverrideRow {
  id: string;
  ownerId: string;
  scopeKey: string;
  layer: ScopeLevel;
  key: string;
  itemId: string;
  /** JSON-serializable. */
  value: unknown;
  updatedAt: number;
  updatedBy: string;
}

export interface SettingsStore {
  /** The owner's overrides of `key` at any of these scopes. */
  list(ownerId: string, key: string, scopeKeys: readonly string[]): Promise<OverrideRow[]>;
  /** Every override the owner has, oldest first, for the scope tree. */
  listAll(ownerId: string): Promise<OverrideRow[]>;
  /** Insert, or replace the row with the same (scope, key, item). Returns the row it replaced. */
  put(row: OverrideRow): Promise<OverrideRow | undefined>;
  /** Delete one override; returns the row it removed. */
  remove(ownerId: string, scopeKey: string, key: string, itemId: string): Promise<OverrideRow | undefined>;
}
