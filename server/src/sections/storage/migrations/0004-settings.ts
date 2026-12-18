import type { Migration } from '@prdash/contracts';

/** `setting_override` (settings, ADR-0006): the text is the settings section's SETTING_OVERRIDE_SCHEMA, kept equal by a test there. */
export const SETTINGS_V4 = `CREATE TABLE setting_override (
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

/** Migration 4, of the settings section (ADR-0010, ADR-0025: one file per migration; `index.ts` is generated from this folder). */
export const migration: Migration = { version: 4, section: 'settings', up: SETTINGS_V4 };
