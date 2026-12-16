# Research: the hosted future, without building it

- Feature: F00 Architecture foundation
- Status: research input for `/speckit-plan`; nothing here is decided until it is an ADR
- Date: 2026-12-16
- Binding: constitution, Constraints ("F00 names the seam where it would attach, and nothing is built for it now"), US7 and AC-F00-6.3.

## Summary

The cheap, valuable work now is not "multi-tenant readiness". It is five habits that cost almost nothing before M1 and a lot after it:

1. Async storage ports with portable SQL and globally unique ids.
2. An explicit `Principal` on every request, and an owner on every user-owned row.
3. A record of which platform account can see which repo.
4. Change events keyed by platform facts, not by poll time.
5. Background work as serializable jobs in a table, not closures or PM2 calls.

Postgres, OAuth, webhooks, tenancy and RBAC should not be built at all. One thing should be forbidden outright: a "hosted mode" flag on the local binary that relaxes loopback binding.

## 1. What "hosted" would plausibly mean

| Shape | What it is | First demand |
|---|---|---|
| **A. Team metrics service** | Receives exported metrics, or reads platform data under an app identity, and shows Team health for a team. Everything else stays local. | Managers (F14). The constitution routes this through export files today; demand will show up here first. |
| **B. Full multi-user web app** | Queue, Focus, review, settings and AI review all run on a server; users sign in through a browser. | Teams that don't want Node, PM2 and `claude` on every machine. |
| **C. Hybrid with local runners** | Hosted queue, ranking, settings and metrics. Agent reviews run on runners on developer machines or client-controlled agents, which lease jobs and push findings, like self-hosted CI runners. | Consultancies whose clients forbid code leaving approved machines. Brand packs per client (F16) and ADR-0006's "data project where code must not leave the machine" make this the likeliest shape here. |

What each needs that phase 1 lacks:

| Capability | Phase 1 | A | B | C |
|---|---|---|---|---|
| Identity | Per-launch token, one implicit user | SSO for viewers | SSO, sessions | SSO, plus runner registration |
| Tenancy | None | Team or org | Org, client data isolated | Org, runner pools per client |
| Server-side credentials | None, by design | App identity (GitHub App installation, ADO service principal) | Per-user OAuth refresh tokens in a vault | Per-user OAuth on server; runners use local git credentials |
| Storage | One SQLite file | Postgres | Postgres | Postgres |
| Job queue | PM2 worker plus SQLite jobs | Small | Required | Required, with remote leasing |
| Ingestion | Polling every 2 min, per user | Webhooks plus reconciliation | Webhooks, shared across users | As B |
| Secrets | File, keychain, env, CLI-login references | Vault | Vault plus KMS | Vault on server, references on runners |
| Audit | Activity log (AC-F00-8.5) | Access log | Who posted, who saw what | As B, plus runner provenance on findings |
| Agent isolation | Detached worktree on the user's machine | n/a | Container or microVM per run, multi-tenant | Unchanged from phase 1 |

Shape B costs most and fights the constitution hardest: it moves client code and AI engines onto a shared server. Shape C keeps principle V ("checkout untouchable", "no network for agents") intact because the review still runs where the code already lives. **Recommendation: design the seams for C, which also covers A, and treat B as C with a server-side runner.**

## 2. Seams to put in now

Each seam is a port with one local implementation in phase 1. "Cost now" is the work beyond what phase 1 needs anyway.

| # | Seam | Phase 1 | Hosted | Cost now |
|---|---|---|---|---|
| S1 | **Storage ports**: repositories per aggregate returning `Promise`s, plus a unit of work | `better-sqlite3` behind async wrappers; plain SQL migrations | Postgres adapter, same interfaces and contract tests | Small: about a day of conventions |
| S2 | **Principal and ownership**: every request and job carries a `Principal`; user-owned rows carry `owner_id` | One local principal (a ULID made at first start), resolved by the loopback-token check | SSO session, then principal lookup | Tiny: one column on about eight tables, one middleware |
| S3 | **Account visibility**: `platform_account` (source, platform user id, login) and `repo_access(account_id, repo_id)` | Filled by discovery; F01 already lists what each credential sees | Shared PR cache filtered by the viewer's accounts | Small |
| S4 | **Credential provider**: connectors, git and engines receive a `TokenSource` (`getToken(): Promise<ShortLived>`) or a git-auth handle, never a reference | File, keychain, env and CLI-login resolvers (ADR-0005) | OAuth tokens from a vault, refreshed server-side | Tiny: it is F12's module with a narrower interface |
| S5 | **Change source**: `ChangeSource` emits `ChangeEvent`s with a platform-derived key; the store dedupes on `(source_id, event_key)` | Poller (F01) | Webhook receiver plus a slower reconciliation poll emitting the same keys | Small; F00 specifies the pipeline anyway |
| S6 | **Job queue port**: `enqueue(kind, payload, {dedupeKey, runAt, priority})`, `lease`, `complete`, `fail`; JSON payloads of ids; idempotent handlers | `jobs` table in SQLite; a worker entry point that PM2 runs | `pg-boss` or a cloud queue; remote runners lease review jobs over HTTPS | None extra: AC-F00-9.1/9.2 already require leased, exactly-once jobs. The seam is only that leasing is an interface |
| S7 | **Review executor**: "where a review runs" separate from "which engine" | In-process: worktree plus engine (ADR-0003) | Remote runner: lease, run locally, post findings JSON | Tiny |
| S8 | **Public-action service**: the only path that posts; writes actor, action id, kind, target, head SHA, result | The Activity log rows for posts (AC-F00-8.5) | Same rows, append-only, retained, shipped to a SIEM | None extra: AC-F00-4.2 needs a single code path |
| S9 | **API versioning**: `/api/v1`, schema-generated client, WebSocket messages `{v, type, …}` | v1 only; UI and server ship together | Independent deploys, N-1 support | Tiny |
| S10 | **Deployment config vs settings**: data dir, log sink, DB URL, worker count from file plus `PRDASH_*` env, validated at boot; user settings stay in the cascade | Config file; bind address not configurable | Container env, secrets from vault | Tiny |
| S11 | **Settings layers**: the resolver walks a list of layers, so a locking `policy` layer can sit above Global | Global → source → org/project → repo (ADR-0006) | Org policy that sets and locks keys, for example "engine is the licensed CLI for client X" | Tiny, if done before the resolver is written |
| S12 | **Contextual logging**: section-namespaced child loggers with correlation id, plus `principalId` and `jobId` | `pino` to rotated files (AC-F00-8.4, 9.1) | Same JSON to a log pipeline | Tiny: add two context fields |

Notes on the seams that are easy to get wrong:

**S1, async from day one.** `better-sqlite3` is synchronous, which is its appeal. If repositories return plain values, that signature spreads through ranking, sync and every route, and moving to any network database means rewriting every caller. Keep the domain-facing ports async even though the adapter is sync.

- `db.transaction(fn)` cannot span an `await`. Expose a unit of work that runs a synchronous callback against repository handles; a Postgres adapter can implement it with `BEGIN … COMMIT`.
- Write portable SQL: `INSERT … ON CONFLICT … DO UPDATE` (valid in both) instead of `INSERT OR REPLACE`; no `rowid`, untyped columns, SQLite date functions or JSON1 queries in domain code. Timestamps are UTC, in one representation everywhere.
- A dual-dialect query builder (Kysely supports `better-sqlite3` and `pg`) is optional and worth one line in the storage ADR. No Postgres test matrix now.

**S1, ids.** Use ULIDs (or UUIDv7) for app rows and natural keys for platform entities (`github.com/acme/api#123`, `dev.azure.com/acme/Proj/api!456`). Autoincrement integers collide when two users' exports are merged, and that merge is already a phase-1 requirement (F14: "A team view combines exported files").

**S2, "me" is not a constant.** Focus reasons (F03) and "no per-person ranking" (F14) depend on who is asking. Ranking and Focus take the principal as a parameter (`focusFor(principal, pr)`), never a global.

**S3, a phase-1 problem, not only a hosted one.** ADR-0006 allows a project-level "service-account PAT". Under that credential, "review requested from me" and "posted as the user's own comment" (F09) resolve to the service account, not the person. Phase 1 needs the human's platform identity per source stored separately from the credential's identity. The same table lets a hosted service filter a shared cache. Raise this on F12 before M1.

**S5, keys from the platform, not the clock.** A poll and a webhook must produce the same key for the same fact: `pr:<nodeId>:head:<sha>`, `comment:<platformId>`, `review:<platformId>`, ADO `pr:<id>:iteration:<n>`. Keys built from poll time or a local counter guarantee duplicate auto-review runs once webhooks arrive.

**S6, PM2 is deployment, not architecture.** No module imports `pm2` or uses its IPC; workers are plain entry points that PM2, systemd or a container can start. Run PM2 in fork mode only (cluster mode would put several writers on one SQLite file), with WAL and `busy_timeout` set.

## 3. What not to do now, and what is expensive to retrofit

### Do not build now

- **No bind-address option or `--hosted` flag on the local binary.** Loopback is a safety control (principle V). Hosted is a separate deployment entry point with its own auth. Add a fitness test that fails if the server can listen beyond `127.0.0.1`/`::1`.
- **No `tenant_id` columns.** For client work the likely tenancy is one deployment or database per client, which makes the column redundant. If a shared schema is ever chosen, adding it is a mechanical migration over tables that already have `owner_id`.
- No Postgres adapter, dual-dialect CI, OAuth flows, GitHub App or Entra registration, or webhook endpoints.
- No RBAC, admin UI, user management or invitations.
- No remote runner protocol, container sandbox, vault or KMS integration, Dockerfiles or IaC.
- **No shared SQLite file on a network drive as a stand-in for hosted.** WAL is unsafe on network file systems; extend F13's synced-folder warning to SMB and NFS.
- No hosted-only feature flags: dead branches rot.

### Expensive to retrofit if ignored (most expensive first)

| Rank | If ignored | Why it costs later |
|---|---|---|
| 1 | Synchronous storage calls in domain code (S1) | Touches every module and test; async can't be added locally |
| 2 | User-owned state mixed with platform cache, no account visibility (S2, S3) | Viewed marks, drafts, last-reviewed SHA, feedback and approvals become ambiguous once two people share a store. Principle I depends on "every file viewed" being per person. Untangling needs a migration that guesses |
| 3 | Integer ids, display names as identity | Exports can't merge, import can't dedupe, renames and transfers break history (F01 edge case) |
| 4 | Clock-derived event keys, non-idempotent handlers (S5) | Duplicate reviews and notifications when webhooks arrive; every consumer needs auditing |
| 5 | Connectors reading secrets themselves (S4) | Every connector, git fetch and engine launch rewritten for OAuth |
| 6 | Jobs as closures, timers or PM2 calls (S6, S7) | No remote runners; F09 limits duplicated |
| 7 | Posts scattered across routes (S8) | Hosted audit unprovable; principle IV by convention only |
| 8 | Resolver hard-wired to four levels (S11) | Rewriting the most-used function and its property tests |
| 9 | Unversioned API, config mixed with settings (S9, S10) | Mechanical, but noisy |

## 4. Constitution conflicts a hosted mode would raise

Lifting "no hosted component" is a MAJOR amendment; each row below needs wording in it.

| Rule | Conflict | Translation that keeps the intent |
|---|---|---|
| **V. Secrets by reference** | A server must hold OAuth refresh tokens and app keys; `gh`, `az` and `claude` logins don't exist there. | The database still stores only a reference, now a vault key id. Tokens are per user, short-lived and least-scope. The scanner still covers DB, logs and exports. |
| **Constraints: no service account** | Webhooks and metrics backfill need an app identity. | Allow an app identity for read and ingest only. Every platform write uses the acting user's token; `PublicActionService` accepts only a user `TokenSource`, so the type system enforces it. |
| **V. Loopback only** | A hosted UI is network-reachable. | The local binary and local runners stay loopback forever. Hosted uses TLS, SSO sessions, CSRF tokens, strict same-origin, no CORS; the Host/Origin tests carry over. |
| **V. Checkout untouchable; agents have no network** | Shape B has no user checkout and would clone client code onto a shared server. | Prefer C: reviews stay where the clone lives, ADR-0003 unchanged. Any server-side execution is per scope, off by default, in a microVM per run with no egress except the engine, and refuses scopes marked "code must not leave the machine". |
| **IV. Nothing posts without a click** | Server automation grows easily: webhook-triggered comments, bot nudges (F15). | Unchanged. A webhook may enqueue a review and raise a PR, never post. Each post needs an action id bound to an authenticated session. No bot identity ever posts. |
| **I. An approval means a person read it** | Shared state could leak "viewed" between people. | Viewed marks and approvals are keyed by principal (S2) and record the head SHA. |
| **VIII. Team-level metrics only** | Central data makes a per-person leaderboard one query away. | Structural: the metrics service stores team aggregates with a minimum group size (for example n ≥ 5); reviewer ids are pseudonymized at export. |

## 5. Data portability

The SQLite file is not the portability format: it is tied to the schema version and holds the platform cache. F11, F13 and F14 each need an export; one format is cheaper than three.

**`prdash-export` v1**: a zip of

```
manifest.json        format, formatVersion, appVersion, schemaVersion, exportedAt,
                     exporter { principalId, platformAccounts[] }, sections[], sha256 per file
settings.json        scope tree keyed by natural keys, overrides, layer
credentials.json     placeholders only: { scope, kind, note }
prompts.json, rules.json
brand-packs/         pack JSON and logos embedded (paths mean nothing elsewhere)
review-state.ndjson  viewed files (path, blob SHA, head SHA), last-reviewed SHA, per principal
drafts.ndjson        opt-in: unsent text can hold sensitive review content
ai-runs.ndjson       runs, engine, model, preset, cost, findings, private feedback
actions.ndjson       posts from the Activity log
metrics.ndjson       change events and timings, reviewer ids pseudonymized
```

Rules:

- Each section has a JSON Schema in `shared/` and its own version. Importers accept the current and previous version.
- Platform entities use natural keys plus platform ids; app rows use ULIDs. Import is an idempotent upsert, so re-importing is safe and merging several users' files dedupes.
- **Excluded**: the platform cache (re-fetchable, and visibility differs per account), worktrees, logs, secrets. `check:secrets` runs on an export in tests (AC-F12-1.3).
- Credential placeholders turn import into guided re-connection, locally or hosted.
- The F14 team view is this format with only `manifest`, `metrics` and a coverage block.

Cost now: the manifest, the schemas and natural keys. Sections arrive with their features.

## 6. Proposed ADRs and open questions

Numbers are assigned on merge. H3, H5 and H7 can fold into the API, event and storage ADRs F00 already owes.

- **H1: Hosted is a future, separate deployment behind named ports.** Phase 1 implements only local adapters for storage, principal, credentials, change source, job queue, review executor and logging. The local binary never binds beyond loopback and has no hosted flag; a fitness test enforces it. Hosted work starts only after a constitution amendment and an ADR choosing the shape.
- **H2: Storage through async repository ports, portable SQL, ULIDs, UTC.** Domain code calls async repositories and a unit of work; only `server/store` writes SQL, valid in SQLite and Postgres. App ids are ULIDs; platform entities use natural keys plus platform ids. No Postgres adapter is built.
- **H3: Principal, ownership and account visibility.** Every request and job carries a `Principal`; user-owned tables carry `owner_id`; the human's platform identity per source lives in `platform_account`, separate from credentials, with `repo_access`. No `tenant_id`.
- **H4: Connectors get tokens from a `TokenSource`.** Connectors, git and engines never see a reference or read a secret file. Platform writes require a user `TokenSource`.
- **H5: Change events carry platform-derived idempotency keys.** Every source emits through `ChangeSource`; the store dedupes on `(source, key)`. Polling stays as reconciliation when webhooks come.
- **H6: Background work is a job-queue port; PM2 is a deployment detail.** JSON jobs with dedupe keys, leases and retries in a `jobs` table; workers are plain entry points; no code imports PM2; fork mode only.
- **H7: One public-action service.** Every post goes through it, needs an action id from a user gesture, and writes an Activity-log row with actor and head SHA.
- **H8: `prdash-export` v1 is the only export format.** It serves settings export, the team view and a later move to hosted.

### Open questions for the owner (ranked)

1. **Which hosted shape, and who would run it?** Internal to one firm, one deployment per client, or a product. This decides tenancy and whether `tenant_id` ever exists.
2. **May client code ever leave developer machines for a hosted runner?** If never, C is the only option and S7 matters most.
3. **Service-account credentials (ADR-0006 example).** Under a service-account PAT, who is "me" for Focus, and whose name is on a posted comment? Proposed: the human's account per source is stored separately, and posting with a non-personal credential is refused or clearly labelled. This affects M1.
4. **Accept async repository ports over `better-sqlite3` (H2)?** About a day now against a rewrite later. Kysely or hand-written SQL?
5. **PM2 for end users.** AC-F00-9.1 uses the repo's PM2 config, and ADR-0001 proposes `npx prdash`. Should end users install PM2 globally, or should the app supervise its own worker and leave PM2 to developers and the pilot?
6. **What triggers hosted work?** Proposed: the pilot shows the export-and-merge team view is used weekly and is too painful, or two clients ask for no-install access. Until then, seams only.
7. **Brand packs per client (F16).** If a pack belongs to a source scope, it maps cleanly onto per-client hosted tenants later.
