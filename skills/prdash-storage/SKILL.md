---
name: prdash-storage
description: Use when changing the SQLite schema, writing a migration, adding a settings key, or touching the settings scope cascade or settings export in pr-review-dash.
---

# Storage, migrations and settings

- **Only `server/store` touches SQLite.** Other modules call its repositories.
- **Migrations** are plain SQL files `server/store/migrations/NNNN_name.sql`. Number them in order, never edit a merged one, and land each in its own PR before the features that use it. Back up the database before migrating; on failure, restore and report.
- **WAL mode**, foreign keys on. Index the columns the queue sorts and filters by.
- **Settings keys** are declared in one registry (`server/settings/keys.ts`) with:
  - type, default and allowed values;
  - `globalOnly: true|false`;
  - `secret: false`. Secret values are never settings; only references are.

  Adding a key means adding it to the registry, the Settings UI, and the spec's list in [F11](https://github.com/wdonaldson/pr-review-dash/issues/12).
- **Resolve every read** with `settings.get(key, scope)`, which walks from the repo up to Global ([ADR-0006](../../docs/adr/0006-settings-scope-cascade.md)). Writes go to exactly one scope. Global-only keys reject non-Global writes.
- **Export** includes settings, overrides, prompts and rules; never secrets. A test checks this against the registry.
- **Retention** jobs delete old runs and events by the retention setting, in batches.
