# 0010: Storage ports, ids and migrations

- Status: **Accepted** (owner, 2026-12-16)
- Date: 2026-12-16
- Deciders: owner

## Context

ADR-0002 fixes one SQLite file. F00 must set the domain model, schema v1, migrations and backup (#107, AC-F00-6.1), in a way that does not lock the code to a synchronous driver or to ids that collide when exports merge (F14). Research: [hosted-future](../../specs/000-architecture-foundation/research/hosted-future.md) S1–S2, [feature-integration](../../specs/000-architecture-foundation/research/feature-integration.md) §3.

## Decision

- **Async ports.** Domain and app code call async repository interfaces and a `UnitOfWork` whose callback is synchronous (no `await` inside a transaction). `better-sqlite3` sits behind them in `storage` only. `runImmediate` (`BEGIN IMMEDIATE`) is used for leases and budget reservations.
- **One owner per table.** Each section registers its repositories and migrations; only that section writes its tables.
- **Ids.** ULIDs for app rows; natural keys plus the platform's stable id for platform entities (GitHub node ids, ADO GUIDs), never display names. `change_event.seq` is the only integer key, a local order.
- **Ownership seam.** User-owned rows carry `owner_id` (the `Principal`). No `tenant_id` ([ADR-0019](0019-hosted-seam.md)).
- **Portable SQL.** `INSERT … ON CONFLICT … DO UPDATE`; no `INSERT OR REPLACE`, no `rowid` semantics, no JSON1 in domain code; UTC integer ms; money in micro-USD.
- **Migrations.** Numbered, forward-only, plain SQL, tagged with their section. Before any pending migration the runner writes a backup (`<dataDir>/backups/prdash-<from>-<to>-<time>.db` via the SQLite backup API), applies all pending migrations in one transaction, and restores the backup on failure. History is in `migration_history` and shown in Settings → About.
- **Versions.** `meta.schema_version` is an integer. A newer DB than the app refuses to start with a clear message (no downgrade).
- The model is in [data-model.md](../../specs/000-architecture-foundation/data-model.md).

### A failed migration: backup, verify, restore, report

AC-F13-1.2 and AC-F00-6.1 hold when these four steps run in this order, in `storage`, before the service or worker serves anything. Names below are the `<dataDir>` paths of this ADR.

1. **Backup.** Before applying a pending migration, write `<dataDir>/run/migrating.json` (`from`, `to`, backup path, start time) and take the backup with the SQLite backup API to a temporary name in `<dataDir>/backups/`. Verify it right away: open the copy read-only, `PRAGMA integrity_check` returns `ok`, and `meta.schema_version` equals `from`. Only then rename it to `prdash-<from>-<to>-<time>.db`. A backup that does not verify stops the upgrade before any migration runs, and the live database is untouched.
2. **Apply.** Run all pending migrations in one transaction. On success, delete `migrating.json` and add the rows to `migration_history`. On an error the transaction rolls back and the next step runs at once.
3. **Verify, then restore.** Restore also runs on the next start if `migrating.json` is still there (the process died mid-migration). Before touching the live file, verify the backup again (same two checks as step 1). Then, with no other connection open (single instance, [ADR-0009](0009-background-operations-lifecycle.md)):
   - move the failed database, and its `-wal` and `-shm` files, to `<dataDir>/backups/prdash-failed-<from>-<to>-<time>.db` (kept for diagnosis, never overwritten or deleted by the app);
   - copy the backup beside the live path under a temporary name, `fsync`, and rename it into place;
   - open the restored file and check `PRAGMA integrity_check` and that `meta.schema_version` equals `from`; then delete `migrating.json`.
   If the backup is missing or fails verification, the app restores nothing, leaves every file where it is, and reports that (step 4). It never deletes a backup after a failure.
4. **Report.** The app refuses to start on the new version and exits non-zero. It names, on the terminal (`prdash start`) and in `prdash logs`: the failing migration (number and owning section), the error, the backup path, the kept failed-database path, and what to do (run the previous version, which opens the restored file; or send a diagnostics bundle, [ADR-0017](0017-logging-correlation-and-activity.md)). It logs at `prdash:storage:migrate` with the error and the paths (no row data), and after a successful restore adds an Activity entry (kind `system`) to the restored database.

Test (AC-F13-1.2, test first): a fixture migration that throws after changing rows restores the pre-migration content (the `.dump` of the restored file hashes equal to the `.dump` taken before), keeps the failed file, and leaves `migration_history` and `meta.schema_version` as they were. Further cases: a killed process (`migrating.json` present), a corrupt backup, and a missing backup. The runner has one code path for all of them.

## Consequences

- A second adapter (Postgres) would implement the same ports; no caller changes.
- Exports from several users merge without collisions; renames and transfers keep history.
- About a day of conventions now; repositories are a little more code than inline SQL.
- No downgrade path: users restore a backup instead.
- A failed migration costs one backup file and one kept failed file per attempt, both outside the retention sweep until the user clears them.

## Alternatives considered

| Option | Why it lost |
|---|---|
| Synchronous repositories | Simplest now; the signature spreads everywhere and cannot become async later |
| An ORM (Prisma, Drizzle) | Codegen and migration tooling heavier than needed; less control of portable SQL |
| Kysely as a dual-dialect query builder | Good fit, but a layer we don't need before a second dialect exists; revisit then |
| Autoincrement integer ids | Collide when exports merge |
| Event sourcing | The platform owns current state; replaying our log would not reconstruct it |
| Down migrations | Rarely correct; backup and restore is simpler and tested |
