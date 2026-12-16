// The settings store port and the table behind it. See ADR-0006, ADR-0010 and data-model.md (`setting_override`).
// The port types live in @prdash/contracts (settings-store.ts), so the SQLite adapter in `storage` can implement them;
// this section ships the table definition and the in-memory adapter (adapters/memory-store.ts). Nothing here imports a database.

export type { OverrideRow, SettingsStore } from '@prdash/contracts';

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
