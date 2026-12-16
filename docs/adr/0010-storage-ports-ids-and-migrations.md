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

## Consequences

- A second adapter (Postgres) would implement the same ports; no caller changes.
- Exports from several users merge without collisions; renames and transfers keep history.
- About a day of conventions now; repositories are a little more code than inline SQL.
- No downgrade path: users restore a backup instead.

## Alternatives considered

| Option | Why it lost |
|---|---|
| Synchronous repositories | Simplest now; the signature spreads everywhere and cannot become async later |
| An ORM (Prisma, Drizzle) | Codegen and migration tooling heavier than needed; less control of portable SQL |
| Kysely as a dual-dialect query builder | Good fit, but a layer we don't need before a second dialect exists; revisit then |
| Autoincrement integer ids | Collide when exports merge |
| Event sourcing | The platform owns current state; replaying our log would not reconstruct it |
| Down migrations | Rarely correct; backup and restore is simpler and tested |
