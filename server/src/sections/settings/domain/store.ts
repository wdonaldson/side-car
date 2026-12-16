// The settings store port and the table behind it. See ADR-0006, ADR-0010 and data-model.md (`setting_override`).
// Storage (agent A) writes the SQLite adapter and the migration against SETTING_OVERRIDE_SCHEMA; this section ships only
// the in-memory adapter (adapters/memory-store.ts). Nothing here imports a database.

import type { ScopeLevel } from '@prdash/contracts';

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

/** The table for the storage section's migration (portable SQL, ADR-0010). `value` is JSON text. */
export const SETTING_OVERRIDE_SCHEMA = `CREATE TABLE setting_override (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL,
  scope_ref TEXT NOT NULL,      -- natural key of the scope, e.g. gh:github.com/acme/api
  layer TEXT NOT NULL,          -- global, source, org, repo
  key TEXT NOT NULL,            -- <section>.<name>
  item_id TEXT NOT NULL DEFAULT '',  -- merge-by-id collections: the item; '' otherwise
  value TEXT NOT NULL,          -- JSON
  updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL,
  UNIQUE (owner_id, scope_ref, key, item_id)
);
CREATE INDEX setting_override_by_key ON setting_override(owner_id, key);`;
