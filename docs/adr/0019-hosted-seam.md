# 0019: Hosted seam: named ports, nothing built

- Status: **Accepted** (owner, 2026-12-16)
- Date: 2026-12-16
- Deciders: owner

## Context

Phase 1 is a standalone tool. The constitution asks F00 to name the seam where a hosted mode would attach and to build nothing for it. Some cheap habits now avoid expensive retrofits; some tempting shortcuts must be forbidden. Research: [hosted-future](../../specs/000-architecture-foundation/research/hosted-future.md).

## Decision

- **Target shape for the seams**: a hosted queue, settings and metrics with **local runners** that lease review jobs and run them where the clone lives (shape C). It also covers a team-metrics service (A). A full web app (B) is C with a server-side runner, and needs a MAJOR constitution amendment.
- **Seams in phase 1** (each a port with one local implementation):
  - Async storage ports, ULIDs, portable SQL ([ADR-0010](0010-storage-ports-ids-and-migrations.md)).
  - **Principal** on every request and job; `owner_id` on user-owned rows; ranking and Focus take the principal as a parameter, never a global "me".
  - Account visibility: `platform_account` (the human's identity per source, separate from the credential's identity) and `repo_access`.
  - `TokenSource` for connectors, git and engines; they never see a reference.
  - `ChangeSource` with platform-derived keys ([ADR-0011](0011-change-event-pipeline.md)).
  - `JobQueue` and a review executor port ([ADR-0008](0008-process-model-and-job-queue.md)).
  - One public-action service ([ADR-0012](0012-api-and-click-only-write-path.md)).
  - `/api/v1` and versioned WebSocket messages.
  - Deployment config (data dir, log sink, worker count) from a file and `PRDASH_*` env, apart from user settings.
  - Resolver layers: an ordered list, so a locking policy layer could sit above Global later.
  - Log context includes `principalId` and `jobId`.
  - `prdash-export` v1 as the single export format ([ADR-0020](0020-packaging-upgrades-and-versioning.md)).
- **Forbidden now**:
  - No bind-address option and no `--hosted` flag. A fitness test fails if the server can listen beyond `127.0.0.1` or `::1`.
  - No `tenant_id` columns. If a shared schema is ever chosen, adding it is a mechanical migration over tables that already have `owner_id`.
  - No Postgres adapter, OAuth, GitHub App, webhooks, RBAC, vault, containers or remote runner protocol.
  - No SQLite file on a network drive as a stand-in (WAL is unsafe there; the app warns on SMB and NFS paths).
  - No hosted-only feature flags.
- **Loopback test**: `e2e/service` starts the service with every config and env combination and asserts it listens only on loopback.

## Consequences

- Hosted work, if it ever starts, replaces adapters, not callers.
- The human-vs-credential identity split is needed in phase 1 anyway (service-account PATs, owner decision 7).
- A few columns and parameters now that phase 1 alone would not need.

## Alternatives considered

| Option | Why it lost |
|---|---|
| Build for a full hosted web app now | Moves client code and engines onto a shared server; fights principle V |
| `tenant_id` everywhere now | Likely redundant (one deployment per client); easy to add later |
| A `--hosted` flag on the local binary | Relaxes a safety control in the binary every user runs |
| Do nothing | Synchronous storage, global "me" and clock-keyed events are the costliest retrofits |
