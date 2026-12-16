---
name: prdash-storage
description: Use when changing the SQLite schema, writing a migration, adding a settings key, or touching the settings scope cascade or settings export in side-car.
---

# Storage, migrations and settings

- **Only the `storage` section (`server/src/sections/storage`) touches SQLite.** Other sections call the repository ports ([ADR-0010](../../docs/adr/0010-storage-ports-ids-and-migrations.md)).
- **Migrations** are plain SQL files numbered `NNNN_name.sql` and tagged with their owning section (ADR-0010). Number them in order, never edit a merged one, and land each in its own PR before the features that use it. Back up the database before migrating; on failure, restore and report.
- **WAL mode**, foreign keys on. Index the columns the queue sorts and filters by.
- **Settings keys** are declared in one registry (`server/src/sections/settings`) with:
  - type, default and allowed values;
  - `globalOnly: true|false`;
  - `secret: false`. Secret values are never settings; only references are.

  Adding a key means adding it to the registry, the Settings UI, and the spec's list in [F11](https://github.com/wdonaldson/side-car/issues/12).
- **Resolve every read** with `settings.get(key, scope)`, which walks from the repo up to Global ([ADR-0006](../../docs/adr/0006-settings-scope-cascade.md)). Writes go to exactly one scope. Global-only keys reject non-Global writes.
- **Export** includes settings, overrides, prompts and rules; never secrets. A test checks this against the registry.
- **Retention** jobs delete old runs and events by the retention setting, in batches.
