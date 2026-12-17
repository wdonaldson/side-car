# Implementation Plan: F00 Architecture foundation

**Branch**: `f00-architecture` | **Date**: 2026-12-16 | **Spec**: [spec.md](spec.md) | **Epic**: [#101](https://github.com/wdonaldson/side-car/issues/101)

**Input**: Feature specification from `specs/000-architecture-foundation/spec.md`, the four research reports in [research/](research/), and the owner's direction (Node + PM2, criteria engine F17, app shell F18).

## Summary

F00 fixes the shape of the app before M1. The app is **22 sections** (the 21 of ADR-0007 plus the web section `ui`, [ADR-0023](../../docs/adr/0023-ui-primitives-section.md)) in one TypeScript npm workspace. Each section owns its code, data, tests, e2e suite and log namespace, and may only depend on sections in a lower tier. Two processes run under PM2: a thin **service** (loopback HTTP and WebSocket, user writes) and a **worker** (scheduler, sync, event consumers, criteria evaluation, agent runs, housekeeping). They share one SQLite file, which is also the only channel between them: a job table and an event log. Every platform write goes through one section (`actions`) and needs a click-bound action id. Views, urgency criteria, auto-review triggers, risk tiers and bulk pre-filters are data for one criteria engine (F17); safety floors stay in code. Every agent run is estimated, reserved against a cost ledger, run in a hardened sandbox and recorded in the Activity log. The hosted future gets named seams (Principal, async storage ports, job-queue port), and nothing else.

Decisions are in [research.md](research.md) and ADRs [0007](../../docs/adr/0007-sections-and-dependency-rule.md)–[0020](../../docs/adr/0020-packaging-upgrades-and-versioning.md), all **Proposed** until the owner accepts them. Questions only the owner can answer are in [owner-decisions.md](owner-decisions.md).

## Technical Context

**Language/Version**: TypeScript 5.x (strict) on Node.js 22 LTS. One npm workspace.

**Primary Dependencies**:
- Service: Fastify (HTTP and WebSocket via `@fastify/websocket`), TypeBox for every schema (API, settings keys, criteria, theme packs, export files).
- Storage: `better-sqlite3` (WAL), plain SQL migrations, async repository ports.
- Platforms: `@octokit/graphql` and `@octokit/rest`; plain `fetch` (undici) for Azure DevOps REST 7.x.
- Processes: `execa` for git and engine CLIs (confined to two sections).
- Logging: pino, `pino-roll` for app-owned rotation.
- UI: React, Vite, TanStack Query, a virtualized list and diff view; a component library developed in **Storybook** ([ADR-0022](../../docs/adr/0022-mock-platforms-engine-and-storybook.md)).
- Platform editions: GitHub.com, Enterprise Cloud and Enterprise Server; Azure DevOps Services and Server. Auth: ADO PATs, GitHub SSH keys for git and a token (`gh` login or PAT) for the API; HTTPS proxy and custom CA bundles ([#145](https://github.com/wdonaldson/side-car/issues/145)).
- Runner: PM2 (fork mode, one instance per app), pinned as a local dependency and driven only by the `prdash` launcher.
- Ids: ULID.
- Checks: ESLint, stylelint, dependency-cruiser, contract-shape baselines (`check:contracts`).

**Storage**: one SQLite file per user (`~/.prdash/prdash.db`, configurable), WAL mode, `busy_timeout=5000`. Numbered migrations with a backup first ([ADR-0010](../../docs/adr/0010-storage-ports-ids-and-migrations.md)).

**Build harness** ([ADR-0022](../../docs/adr/0022-mock-platforms-engine-and-storybook.md)): stateful mock GitHub and Azure DevOps servers (scenarios, fixed clock, fault injection, real git over HTTP and SSH) and a mock review engine. The same app code runs in `dev:mock`, e2e, Storybook and live. No telemetry ([ADR-0021](../../docs/adr/0021-no-telemetry.md)).

**Testing**: Vitest (one project per section, generated from `sections.json`), Playwright (one project per section with a screen), integration suites for backend-only sections, a fixture platform server for GitHub and Azure DevOps, fast-check for resolver and criteria properties ([ADR-0018](../../docs/adr/0018-testing-by-section-and-ac-traceability.md)).

**Target Platform**: developer laptops: macOS and Linux supported; Windows best effort until PM2 signal handling is proven there. Browser: current Chromium, Firefox and WebKit.

**Project Type**: local web application (loopback service + SPA) with a background worker.

**Performance Goals** (each has a named check, AC-F00-6.2):

| Budget | Target | Check |
|---|---|---|
| Queue re-render, 500 PRs | < 100 ms | `perf:queue-render` (Playwright trace) |
| Open a 2,000-file diff | < 2 s | `perf:diff-open` (Playwright) |
| Evaluate every criterion over 500 PRs | < 50 ms in the worker | `bench:criteria` (Vitest bench) |
| Change event to UI invalidation | < 1 s (250 ms tail) | `e2e/sync` timing assertion |
| Read API p95 on 500 PRs | < 50 ms | `bench:api` |
| Cold start to first paint from cache | < 3 s | `perf:cold-start` |
| Memory | service < 300 MB, worker < 600 MB | PM2 `max_memory_restart` + `perf:memory` |
| Per-PR gate, one-section change | < 5 min on a 2020-era laptop (`npm run ci` < 90 s, `e2e:affected` < 3 min) | CI timing summary (AC-F00-8.2, SC-F00-4) |

**Constraints**: loopback only, per-launch token, Host and Origin checks; no secret in the database, logs, prompts, exports or UI; nothing posts without a click; phase 1 standalone (no hosted or shared component); agents run only in detached worktrees with Read, Grep and Glob; works offline from cache.

**Scale/Scope**: about 500 open PRs across 10–50 repos and two platforms per user; up to 20 agent runs a day; 19 feature epics (F00–F18).

## Constitution Check

*Gate before Phase 0, re-checked after Phase 1. Result: **pass**, with three items that need the owner (see Complexity Tracking).*

| Principle | Status | How the design meets it |
|---|---|---|
| I. An approval means a person read the change | Pass | Approval policy is one function in `review/domain`, enforced again server-side in `actions`, the only write path. Viewed marks are per Principal and per content hash; approvals record the head SHA. Bulk cap of 5 is in the `actions` code path, not a setting. |
| II. AI is advisory | Pass | `ai.*` facts are a quarantined origin: the criteria validator rejects them in risk-tier, fast-path, bulk-prefilter and agent-detector kinds. Ranking signals see a raise-only AI view; the host clamps negative AI contributions. One AI state per PR, mapped from job states ([ADR-0014](../../docs/adr/0014-criteria-engine.md)). |
| III. GitHub holds the scope | Pass, with a flag | ACs are the epic's. `spec.md` lacks **AC-F00-2.5**, which the epic has; re-pull before `/speckit-tasks`. AC-F00-1.2 says "F01–F15", but F16–F18 exist; the traceability table covers F01–F18 and the epic wording should follow. |
| IV. Nothing posts without a click | Pass | `ConnectorWrites` methods require an `ActionContext`; only `actions` may import the write port (dependency-cruiser). No criterion kind has a post field. Background work never posts ([ADR-0012](../../docs/adr/0012-api-and-click-only-write-path.md), [ADR-0009](../../docs/adr/0009-background-operations-lifecycle.md)). AC-F03-6.6 (away-mode routing) conflicts: owner decision 5. |
| V. Safe by construction | Pass | Secrets are a `Secret` type, revealed only in client and spawn adapters; three-layer redaction and a canary test. Agent sandbox: no Bash, env allowlist, repo hooks and MCP not loaded, canary gate ([ADR-0016](../../docs/adr/0016-agent-sandbox-hardening.md)). A fitness test fails if the server can bind beyond loopback. |
| VI. Both platforms | Pass | One `SourceConnector` contract and one contract suite on recorded fixtures for both; capabilities declare gaps so the UI can say so. |
| VII. Built to grow | Pass, amendment needed | Versioned contracts, one registry file, `check:contracts` gates version bumps. The criteria engine turns urgency criteria and auto-review rules into data kinds and adds two code extension points (fact providers, operators): a MINOR amendment (owner decision 2). Settings, themes and storage rules unchanged. |
| VIII. Calm by default | Pass | Notification channels opt-in; OS notifications for background results opt-in; breaker trips are the only default desktop alert. Load shown at team level only. |
| IX. Evidence over assertion | Pass | Every AC has a tagged proof; shots come from the same Playwright runs; `npm run ci` is the gate. |
| X. Proven by section | Pass, wording needed | 22 sections in `sections.json` (the 21 of ADR-0007 plus the web section `ui`, ADR-0023); per-section Vitest and e2e projects; affected-section gate. Two backend-only sections (`connectors`, `workspace`) have integration suites, not Playwright. ACs with nothing to drive in a browser declare a `unit` or `check` proof. Constitution X reads as "e2e for every AC": owner decision 3. |
| XI. Transparent by default | Pass | pino, `prdash:<section>:<component>`, correlation ids in AsyncLocalStorage, redaction in the logger. `activity` section records syncs, runs (rule, model, duration, cost) and posts with the click ([ADR-0017](../../docs/adr/0017-logging-correlation-and-activity.md)). |
| Constraints: standalone, local-first | Pass | One SQLite file, loopback service, user's own credentials. Hosted is named seams only; no `tenant_id`, no hosted flag ([ADR-0019](../../docs/adr/0019-hosted-seam.md)). |
| Constraints: Node + PM2 | Pass | Node 22, PM2 runs `prdash-service` and `prdash-worker`; `npm start` and `prdash run` with no PR work in the foreground without PM2. No section imports `pm2`. |

## Project Structure

### Documentation (this feature)

```text
specs/000-architecture-foundation/
├── spec.md              # pulled from epic #101
├── plan.md              # this file
├── research.md          # decisions, one entry each, linking the four reports
├── data-model.md        # entities, ids, ownership, core tables
├── quickstart.md        # how to validate the architecture once scaffolded
├── owner-decisions.md   # ranked questions only the owner can answer
├── contracts/           # versioned TypeScript interfaces (one file per contract)
├── research/            # the four detailed research reports
└── github/              # epic snapshot
```

### Source code (repository root, after the M0 scaffold)

```text
package.json                 npm workspaces; scripts: ci, test:section, e2e:affected, check:*
sections.json                the section manifest: id, tier, paths, dependsOn, epics, namespace, suites
ecosystem.config.cjs         PM2: prdash-service, prdash-worker (fork mode, one instance each)
packages/
  core/                      @prdash/core: ids (ULID), Result, Clock, Ids, logger factory + redaction,
                             Secret, Registry, Explanation, Principal. No I/O.
  contracts/                 @prdash/contracts: extension-point interfaces + VERSION each, contract
                             test kits, API reports in api/
  shared/                    @prdash/shared: TypeBox API schema, typed client, DTOs, export schemas,
                             pricing tables. No logic.
server/                      @prdash/server
  src/sections/<section>/
    domain/                  pure logic, test-first (imports core and other domain types only)
    app/                     use cases, event consumers, job handlers
    adapters/                I/O (SQL, HTTP, processes)
    api/                     Fastify route plugins
    index.ts                 the only public surface
    test/                    unit and integration tests
  src/registrations.ts       the one place built-in extensions are registered
  src/bin/service.ts         composition root: HTTP/WS + user writes
  src/bin/worker.ts          composition root: scheduler, sync, consumers, agent runs, housekeeping
  src/bin/dev.ts             development and e2e server: the app on fixtures in one process, no database, no worker (`npm run dev`, `dev:mock`, Playwright)
  src/bin/prdash.ts          launcher CLI: start, stop, open, pause, resume, logs, diag, autostart
web/                         @prdash/web
  src/shell/                 frame, navigation stack, keyboard, system states (F18)
  src/theme/                 tokens, packs, the only place literal styles may live (F16)
  src/sections/<section>/    the screens of each section
e2e/<section>/*.spec.ts      Playwright, one project per section with a screen; tests tagged @AC-Fnn-x.y
fixtures/                    recorded GitHub/ADO responses, fixture repos, seed DB, canary repo
packs/builtin.json           built-in criteria: views, urgency, auto-review rules, risk tiers, detectors
scripts/                     affected.ts, check-ac.ts, check-sections.ts, check-secrets.ts, gen-depcruise.ts
```

**Structure decision**: one `server` package with three entry points, not a separate `worker/` package. The worker runs the same section code with a different composition root; a separate package would duplicate sections or reach into server internals.

### Sections

`sections.json` is the machine copy of this table; `check:sections` fails when they differ. Log namespace is always `prdash:<section>:<component>`. "Unit" is the Vitest project named after the section. "Proof suite" is where its ACs are proven end to end.

| Tier | Section | Owns (data) | Epics | Proof suite |
|---|---|---|---|---|
| 1 | `storage` | schema, migrations, `meta`, `job`, `change_event`, `consumer_cursor` (implementations of the queue and log ports) | F13, F00-6.1 | `e2e/storage` (Settings → Local storage) |
| 1 | `credentials` | `credential_ref`, `credential_status`; `Secret`; `TokenSource` | F12 | `e2e/credentials` |
| 1 | `settings` | `setting_override`; key registry; resolver | F11 | `e2e/settings` + property tests |
| 1 | `criteria` | criteria definitions (a settings collection), `criteria_result`; schema, validator, compiler, evaluator, explainer, packs | F17, F00-2.5 | `e2e/criteria` |
| 1 | `activity` | `activity_entry`; the Activity view | F00-8.5 (home epic: owner decision 9) | `e2e/activity` |
| 2 | `connectors` | none (stateless); recordings | F01 (1.1, 1.4, 5.1), F00-2.2 | integration: contract suite on recordings |
| 2 | `workspace` | `clone`, `worktree`; range-diff | F09 (4.x), F06 (git half) | integration: real git in temp dirs |
| 3 | `sync` | source/scope catalog, PR cache, `sync_cursor`, `rate_budget`; emits change events | F01 | `e2e/sync` |
| 4 | `directory` | `person`, `platform_account`, `repo_access`, `team`, `membership` | orphan (owner decision 6); F02, F03, F04, F14 | `e2e/directory` |
| 4 | `facts` | snapshot builder; provenance, risk, ownership, readiness, content check, relations | F04, F05 (readiness), F08 (content check), F02 (fast path) | `e2e/facts` |
| 4 | `conversations` | derived thread state; whose-turn | F07 | `e2e/conversations` |
| 4 | `metrics` | `metric_sample`, `baseline`; p75 | F14, p75 for F02 | `e2e/metrics` |
| 5 | `agent-runner` | `review_run`, `finding`, `finding_feedback`, `prompt_preset`, `cost_ledger`; engines, sandbox, canary, auto-review triggers | F09, F10 | `e2e/agent-runner` + real-engine nightly |
| 5 | `review` | `viewed_mark`, `review_mark`, `draft`; diff assembly; approval policy | F06, F05 (2.x) | `e2e/review` |
| 6 | `ranking` | score breakdown (derived), search index; views and groups via criteria | F02, F08 (grouping) | `e2e/ranking` |
| 6 | `focus` | `snooze`, `hide`, `follow_up`, `away_state`; reasons, Critical | F03 | `e2e/focus` |
| 6 | `actions` | `action`, `action_batch`, `action_result`; the only write path; confirmations; bulk | F05 (actions), F08 (bulk), posts for F03, F04, F07, F15 | `e2e/actions` |
| 7 | `notifications` | `notification_log`, `nudge_log`; digest; OS notifications | F15 | `e2e/notifications` |
| 7 | `service` | launch token, version, diagnostics bundle; composition of routes | F13 (2.x), F00-6.1 | `e2e/service` |
| web | `theming` | tokens, packs, contrast check | F16, F00-5.3 | `e2e/theming` (pixel diffs here only) |
| web | `shell` | navigation stack, keyboard model, system states | F18 | `e2e/shell` |

`core` is a package, not a section. Its logger namespace is `prdash:core:*` and it has its own Vitest project that every gate runs.

**Example namespaces**: `prdash:sync:scheduler`, `prdash:sync:events`, `prdash:agent-runner:queue`, `prdash:agent-runner:cost`, `prdash:agent-runner:sandbox`, `prdash:workspace:worktree`, `prdash:storage:migrate`, `prdash:service:http`, `prdash:web:<section>` (browser logs forwarded through `/api/v1/log`).

### Responsive foundation (constitution XII)

Built in M0/M1 before feature screens, so no screen is ever desktop-only:
- **Tokens** (F16, #114) include fluid type and spacing scales (`clamp()`), radii and touch-target sizes, alongside colour.
- **Layout primitives** in `web/shell`: `AppFrame` (top bar, tabs, navigation stack), `SplitView` (list, detail, action column that becomes a drawer and then a pushed page), `Sheet` (menus and dialogs as bottom sheets on touch), `CardList` (tables become cards in narrow containers), all driven by container queries.
- **Navigation stack** (F18) is shared by every screen and is what makes phone push navigation work.
- **Testing**: three Playwright viewports per UI section ([ADR-0018](../../docs/adr/0018-testing-by-section-and-ac-traceability.md)).
- **Fitness check**: CI fails on fixed pixel widths for layout containers outside the primitives.

### The dependency rule

1. **Tiers point down.** A section may import only sections in a lower tier, plus `core`, `contracts` and `shared`. Same-tier edges are allowed only where listed, and must stay acyclic: `credentials`, `settings`, `activity` → `storage`; `criteria` → `settings`; `facts` → `directory`; `conversations` → `directory`, `facts`; `metrics` → `directory`; `review` → `agent-runner`; `focus` → `ranking`. `service` composes everything and nothing imports it.
2. **Public surface only.** Cross-section imports go through `index.ts`; no deep imports; no cycles.
3. **Pure domain.** `domain/` imports only `core` and other `domain/` types: no `node:*`, `better-sqlite3`, `execa` or `fetch`.
4. **Capabilities are confined.** `better-sqlite3` only in `storage`. `execa` and `child_process` only in `workspace` and `agent-runner/adapters/engines`. Keychain and secret-file reads only in `credentials`. `connectors/write` only from `actions`. The override table only in `settings`. `pm2` only in `server/src/bin/prdash.ts`.
5. **Web sees only `shared`.** `web/` never imports `server/` or `packages/contracts` implementations.
6. **Styles come from tokens.** Literal colours, fonts and radii only in `web/src/theme/tokens/*`.
7. **Extensions register in one file.** `registrations.ts` is the only place built-ins are wired, so fact providers in higher sections never make `criteria` import upward.

dependency-cruiser rules are generated from `sections.json`; ESLint and stylelint carry rules 3, 4 and 6. Each failure names the import or the token to use (AC-F00-5.1, 5.3). [ADR-0007](../../docs/adr/0007-sections-and-dependency-rule.md).

### Process model

```
browser ──HTTP/WS (loopback, token, Host/Origin)──► prdash-service ──┐
                                                    (reads, user writes, │
                                                     enqueue jobs, tail   │  one SQLite file (WAL)
                                                     events → WS)         │  job · change_event ·
                                                                          │  cost_ledger · activity ·
                                                    prdash-worker ────────┘  worker_heartbeat
                                                    (scheduler, sync, consumers,
                                                     criteria, agent runs, housekeeping)
                                                          │ spawns (fresh process per run)
                                                          ▼
                                                    git, claude -p (in a detached worktree)
```

- **Two PM2 apps**, fork mode, one instance each: `prdash-service` and `prdash-worker`. A runaway agent run restarts only the worker.
- **SQLite is the bus.** The service enqueues jobs (`Sync now`, manual and bulk runs); the worker leases them and appends to `change_event`; the service tails `change_event.seq` every 250 ms and pushes `invalidate{keys, seq}` over the WebSocket. No PM2 IPC, so `dev.ts` behaves the same in one process.
- **Jobs** are rows with a dedupe key, `not_before`, priority, lease and attempts. Handlers are idempotent; payloads are ids, with a `payload_version`.
- **Writes** are short per-PR transactions; no transaction spans an `await`.
- **Foreground mode.** `npm start`, or `prdash run` with no PR, starts both roots in one process with no PM2 (`bin/foreground.ts`); background work then lasts only as long as that terminal.

[ADR-0008](../../docs/adr/0008-process-model-and-job-queue.md).

### Background operations

Work that runs with no UI open has its own lifecycle ([ADR-0009](../../docs/adr/0009-background-operations-lifecycle.md)):

- **What runs unattended**: sync polling, auto-review jobs, the digest, cleanup (worktrees, retention, run folders). Nothing unattended ever posts.
- **Scheduler**: event-driven plus timers in the worker, persisted as `job.not_before`. No OS cron.
- **Start at login**: opt-in (`prdash autostart on` installs the PM2 startup entry). If nothing is running, nothing runs; the next open catches up.
- **Single instance**: a lock file plus a `worker_heartbeat` row; a second worker on the same data dir exits without restarting.
- **Sleep, wake and offline**: missed ticks coalesce into one; sources restart with jitter; deferred runs are revalidated and budget-capped on catch-up.
- **Credentials unavailable** (locked keychain): the job waits with a reason and retries on backoff; it never falls back to another credential.
- **Pause all**: one kill switch (`$PRDASH_HOME/PAUSE`) set from the UI header, `prdash pause`, and later the tray. The worker checks it before every lease.
- **Upgrades**: drain, back up, migrate, resume; job payloads are versioned.
- **Start-up cleanup**: stale leases, orphan engine process groups, orphan worktrees and temp files.
- **Resource limits**: concurrency, `nice` for engine processes, worktree disk quota, pause on battery and on metered networks.
- **Results for a user who isn't looking**: Focus and Activity on next open; OS notification only if opted in.
- **Health**: worker heartbeat every 15 s; the UI shows "Background worker not running" after 45 s.
- **Logs**: one folder per run, kept 30 days or 500 MB.
- **Disable and uninstall** remove the PM2 entries and the startup entry.
- **Memory**: each run is a fresh engine process with no session; all state lives in SQLite, so any restart is safe.

### Change events, writes, criteria, cost

- **Change events** ([ADR-0011](../../docs/adr/0011-change-event-pipeline.md)): snapshot state plus an append-only event log (not event sourcing). Platform-derived idempotency keys, per-consumer cursors, `clock.tick`, `backfill=true` on first sync so connecting a source never auto-reviews old PRs. Simulate and cost estimates are a dry-run replay.
- **Writes** ([ADR-0012](../../docs/adr/0012-api-and-click-only-write-path.md)): `/api/v1` from TypeBox schemas with a typed client; every write carries an `ActionContext` (action id, surface, key, confirmation shown). `actions` validates, posts, records the result from the platform's response, and writes Activity.
- **Criteria** ([ADR-0014](../../docs/adr/0014-criteria-engine.md)): versioned JSON criteria over a versioned fact catalog, three-valued, compiled once per version, explained on demand; floors in code after criteria.
- **Cost** ([ADR-0015](../../docs/adr/0015-agent-cost-ledger-and-budgets.md)): estimate (P50/P90), reserve P90 in an append-only micro-USD ledger under every cap on the scope path, settle actuals; a lost result keeps its reservation. Caps are ceilings: lower scopes can lower, never raise.

### Extension points

| Extension point | Kind | Contract file | Registry | Reference implementation |
|---|---|---|---|---|
| Source connector | code | [source-connector.ts](../../packages/contracts/src/source-connector.ts) | `connectors` | GitHub, Azure DevOps; fake platform (test tree) |
| Review engine | code | [review-engine.ts](../../packages/contracts/src/review-engine.ts) | `agent-runner` | `claude -p`; fake engine (test tree) |
| Ranking signal | code | [ranking-and-focus.ts](../../packages/contracts/src/ranking-and-focus.ts) | `ranking` | the nine signals |
| Focus reason | code | [ranking-and-focus.ts](../../packages/contracts/src/ranking-and-focus.ts) | `focus` | the five reasons |
| Notification channel | code | [notification-channel.ts](../../packages/contracts/src/notification-channel.ts) | `notifications` | desktop, digest |
| Settings key | code | [settings.ts](../../packages/contracts/src/settings.ts) | `settings` | every section's keys |
| Fact provider | code (new) | [criteria.ts](../../packages/contracts/src/criteria.ts) | `criteria` | providers in sync, facts, directory, conversations, metrics, review, agent-runner |
| Criteria operator | code (new) | [criteria.ts](../../packages/contracts/src/criteria.ts) | `criteria` | `eq` … `countFiles` |
| Urgency criterion | data kind `urgency` (+ code `SystemAlertSource`) | [criteria.ts](../../packages/contracts/src/criteria.ts) | `criteria` | the nine urgency criteria in `packs/builtin.json`, plus the credential-expiry system alert; worker down, canary failed |
| Auto-review rule | data kind `auto-review` | [criteria.ts](../../packages/contracts/src/criteria.ts) | `criteria` | the five seeded rules |
| Theme and brand pack | data (JSON Schema) | [theme-pack.ts](../../packages/contracts/src/theme-pack.ts) | `theming` | Light, Dark, a sample client pack |

The nine extension points of the epic stay; two are now data kinds with a versioned schema, a registry, a built-in pack and a contract suite, which meets AC-F00-2.1. Ports that are not extension points but are versioned the same way: [logger](../../packages/contracts/src/logger.ts), [activity](../../packages/contracts/src/activity.ts), [job queue](../../packages/contracts/src/job-queue.ts), [storage](../../packages/contracts/src/storage.ts), [change events](../../packages/contracts/src/change-events.ts), [actions](../../packages/contracts/src/actions.ts). Shared types: [extension.ts](../../packages/contracts/src/extension.ts). [ADR-0013](../../docs/adr/0013-extension-registry-and-versioning.md).

### How the F00 backlog maps to this plan

| Issue | Delivered by |
|---|---|
| #102 overview | `docs/architecture.md`, ADR-0007 |
| #103, #104 contracts | `contracts/`, ADR-0013, ADR-0014 |
| #105 events | ADR-0011 |
| #106 API and writes | ADR-0012 |
| #107 domain model | `data-model.md`, ADR-0010 |
| #108 threat model | a task: STRIDE table in `docs/security/threat-model.md`, using ADR-0012, 0016, 0019 controls |
| #109 quality attributes | Performance Goals above; ADR-0018 |
| #110 testing | ADR-0018 |
| #111 packaging | ADR-0020 |
| #112 fitness checks | ADR-0007, ADR-0017, ADR-0018 |
| #17 tech stack | ADR-0001 (updated) |
| new: sections, tests, logs, Activity | ADR-0007, 0017, 0018 |
| new: PM2 runner, recovery, cost | ADR-0008, 0009, 0015, 0016 |

Follow-ups for `/speckit-tasks`: update `AGENTS.md` and `skills/*` paths (`server/agent`, `server/git` become sections); update `skills/prdash-tests` for affected e2e on every push.

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| 22 sections (21, then `ui` by ADR-0023), not the ~6 named in constitution X | Each epic's logic gets one owner, and a one-section PR stays inside the 5-minute gate. F03 alone has 30 ACs. | Fewer, larger sections make the slowest suites run on most PRs and blur ownership of orphan behaviour (teams, Activity). |
| Integration suites instead of Playwright for `connectors` and `workspace`; per-AC proof type | Nothing to drive in a browser; their ACs are proven by contract and git tests | "Playwright for every AC" would add fake UI for back-end ACs. **Needs the owner** (constitution X wording, owner decision 3). |
| Criteria engine replaces two code extension points | F17 requires views, urgency and triggers as data; floors stay in code | Code-only registries make every policy change a release. **Needs a MINOR amendment to VII** (owner decision 2). |
| Async storage ports over a synchronous driver | Keeps a hosted adapter possible without rewriting callers | Sync calls spread through every caller and cannot be made async later. Cost: about a day of conventions. |
