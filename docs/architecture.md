# Architecture

Status: **Accepted** (owner, 2026-12-16; see [ADR-0007](adr/0007-sections-and-dependency-rule.md)), from the F00 plan ([specs/000-architecture-foundation/plan.md](../specs/000-architecture-foundation/plan.md)). Binding with [ADR-0001](adr/0001-tech-stack.md) and ADRs [0007–0022](adr/README.md), all Accepted. Open questions: [owner decisions](../specs/000-architecture-foundation/owner-decisions.md).

## Context

One developer, one machine. PR Review Dash runs locally with the user's own credentials, clones and AI engine. Nothing is hosted.

```
            ┌──────────────── the user's machine ────────────────┐
  user ───► │ browser ──► PR Review Dash ──► local clones,       │
            │                  │             worktree root      │
            │                  ├──► OS keychain, PAT/SSH files  │
            │                  └──► claude -p (or another engine)│
            └──────────────────┼─────────────────────────────────┘
                               ├──► GitHub / GitHub Enterprise
                               ├──► Azure DevOps
                               └──► the AI engine's endpoint
```

## Containers and processes

```
browser (React SPA) ──HTTP/WS, loopback + token + Host/Origin──► prdash-service ──┐
                                                                  reads, user     │
                                                                  writes, enqueue,│   SQLite (WAL), one file:
                                                                  tail events →WS │   job · change_event ·
                                                                                  │   cost_ledger · activity ·
                                              prdash-worker ──────────────────────┘   worker_heartbeat · cache
                                              scheduler, sync, consumers, criteria,
                                              agent runs, digest, housekeeping
                                                     │ spawns a fresh process per run
                                                     ▼
                                              git · claude -p in <worktreeRoot>/<repo>/pr-<n>
```

- **PM2** runs two apps in fork mode, one instance each: `prdash-service` and `prdash-worker` ([ADR-0008](adr/0008-process-model-and-job-queue.md)). `prdash run` runs both in one process without PM2.
- **SQLite is the only channel** between them: the service enqueues jobs; the worker writes change events; the service tails the event log every 250 ms and pushes invalidations over the WebSocket.
- **Background work** (sync, auto-reviews, digest, cleanup) has its own lifecycle: start at login (opt-in), single instance, catch-up after sleep, Pause all, drain on upgrade, cleanup on start, heartbeat banner ([ADR-0009](adr/0009-background-operations-lifecycle.md)). Nothing unattended ever posts.

## Sections

The app is 21 **sections**. Each owns its code, its data, its tests, its proof suite and its log namespace `prdash:<section>:<component>` (constitution X, XI). `sections.json` (repo root, from the M0 scaffold) is the machine copy of this table; `check:sections` fails if they differ. `core` (ids, Clock, logger, `Secret`, Registry, `Principal`) is a shared package, not a section.

Each section has the same shape: `domain/` (pure, test-first), `app/` (use cases, consumers, job handlers), `adapters/` (I/O), `api/` (routes), `index.ts` (its only public surface). Its screens are in `web/src/sections/<section>/`, its e2e tests in `e2e/<section>/`.

| Tier | Section | Responsibility | Owns (data) | Epics | May depend on | Test-first scope | Proof suite | Log namespace |
|---|---|---|---|---|---|---|---|---|
| 1 | `storage` | SQLite, migrations, backup, retention, job queue and event log | schema, `meta`, `job`, `change_event`, cursors | F13, F00 | core | migration runner, retention | `e2e/storage` | `prdash:storage` |
| 1 | `credentials` | Credential references, read at use, test, expiry, permissions | `credential_ref`, `credential_status` | F12 | storage | expiry, permissions, `Secret` | `e2e/credentials` | `prdash:credentials` |
| 1 | `settings` | Key registry, scope tree, resolver, overrides, export | `setting_override` | F11 | storage | resolver (property tests), `min` combine | `e2e/settings` | `prdash:settings` |
| 1 | `criteria` | Criteria engine: facts catalogue, validator, evaluator, explanations, packs | criteria (a settings collection), `criteria_result` | F17 | settings | operators, three-valued logic, floors, strata | `e2e/criteria` | `prdash:criteria` |
| 1 | `activity` | What the app did and why; the Activity view | `activity_entry` | F00-8.5 | storage | entry rendering, no-secret rule | `e2e/activity` | `prdash:activity` |
| 2 | `connectors` | GitHub and Azure DevOps behind one contract; write port for `actions` only | none (recordings) | F01 | credentials | mapping (record first) | integration (contract suite) | `prdash:connectors` |
| 2 | `workspace` | Clone discovery, PR refs, detached worktrees, range-diff, cleanup | `clone`, `worktree` | F09, F06 | credentials, settings, storage | path checks, cleanup policy | integration (real git) | `prdash:workspace` |
| 3 | `sync` | Polling, budgets, offline cache, normalization, change events | PR cache, `sync_cursor`, `rate_budget` | F01 | connectors, credentials, settings, storage | dedupe, ordering, replay, budgets | `e2e/sync` | `prdash:sync` |
| 4 | `directory` | People, accounts per source, "me", teams, load | `platform_account`, `person`, `team`, `repo_access` | F02, F03, F04, F14 (owner decision 6) | sync, settings, storage | identity linking | `e2e/directory` | `prdash:directory` |
| 4 | `facts` | Snapshot builder: provenance, risk, ownership, readiness, content check | `pr_facts` (derived) | F04, F05, F08, F02 | sync, directory, criteria, settings, storage | CODEOWNERS/path-policy matching, file kinds | `e2e/facts` | `prdash:facts` |
| 4 | `conversations` | Threads, whose-turn, replies waiting on me | derived thread state | F07 | sync, directory, facts, storage | whose-turn | `e2e/conversations` | `prdash:conversations` |
| 4 | `metrics` | p75, flow metrics, acted-on rate, export | `metric_sample`, `baseline` | F14, F02 (p75) | sync, directory, storage | business hours, p75, coverage | `e2e/metrics` | `prdash:metrics` |
| 5 | `agent-runner` | Engines, sandbox, canary, queue admission, cost ledger, findings, auto-review triggers | `review_run`, `finding`, `cost_ledger`, `prompt_preset` | F09, F10 | workspace, facts, criteria, settings, credentials, activity, storage | estimates, caps, reservations, parsing, trigger matching | `e2e/agent-runner` | `prdash:agent-runner` |
| 5 | `review` | Diff assembly, viewed marks, since my last review, drafts, approval policy | `viewed_mark`, `review_mark`, `draft` | F06, F05 | workspace, connectors (read), facts, agent-runner, settings, storage | approve unlock, viewed reset | `e2e/review` | `prdash:review` |
| 6 | `ranking` | Signals, score and "why", views and groups, search | derived scores, search index | F02, F08 | facts, conversations, agent-runner, metrics, directory, criteria, settings | signals, AI raise-only clamp | `e2e/ranking` | `prdash:ranking` |
| 6 | `focus` | Focus reasons, Critical, snooze, hide, Not me, away | `snooze`, `hide`, `follow_up`, `away_state` | F03 | ranking, review, conversations, facts, credentials, criteria, settings | reasons, urgency order, snooze wake | `e2e/focus` | `prdash:focus` |
| 6 | `actions` | **The only write path**: action ids, confirmations, PR actions, bulk | `action`, `action_batch`, `action_result` | F05, F08, posts for F03, F04, F07, F15 | connectors (write), review, facts, directory, settings, activity, storage | eligibility, cap of 5, stale head | `e2e/actions` | `prdash:actions` |
| 7 | `notifications` | Digest, opt-in alerts, quiet hours, nudge eligibility | `notification_log`, `nudge_log` | F15 | focus, actions, settings, storage, activity | once per event, nudge eligibility | `e2e/notifications` | `prdash:notifications` |
| 7 | `service` | Loopback server, token, Host/Origin, routes, version, diagnostics bundle | launch token (file, not DB) | F13, F00 | every section (composition) | token, Host and Origin checks | `e2e/service` | `prdash:service` |
| web | `theming` | Tokens, Light/Dark/System, brand packs, contrast | pack reference (a setting) | F16 | shared | pack validation, contrast | `e2e/theming` (pixel diffs) | `prdash:theming` |
| web | `shell` | Frame, navigation stack, keyboard model, system states, confirm dialog | none | F18 | theming, shared | navigation stack, key routing | `e2e/shell` | `prdash:shell` |

Namespace examples: `prdash:sync:scheduler`, `prdash:agent-runner:cost`, `prdash:workspace:worktree`, `prdash:storage:migrate`, `prdash:service:http`, `prdash:web:focus`.

## The dependency rule

1. **Tiers point down.** A section imports only lower tiers (plus `core`, `contracts`, `shared`). Same-tier edges only where the table lists them, and never in a cycle. `service` composes everything; nothing imports it.
2. **Public surface only**: through `index.ts`, no deep imports.
3. **Pure domain**: `domain/` has no I/O imports.
4. **Confined capabilities**: SQLite in `storage`; processes in `workspace` and the engine adapters; secret reads in `credentials`; platform writes only from `actions`; raw overrides only in `settings`; `pm2` only in the launcher.
5. **Web sees only `shared`.**
6. **Styles come from tokens**: literal colours, fonts and radii only in `web/src/theme/tokens`.
7. **One registration file** wires built-in extensions (`server/src/registrations.ts`).

dependency-cruiser (generated from `sections.json`), ESLint and stylelint enforce these; each failure names the import or the token to use. [ADR-0007](adr/0007-sections-and-dependency-rule.md).

## Data flow

1. **Sync.** The worker polls each source with the credential resolved for that scope, maps platform data to the neutral model, upserts the cache and appends change events keyed by platform facts. First sync marks events `backfill` ([ADR-0011](adr/0011-change-event-pipeline.md)).
2. **Derive.** Consumers, in event order, rebuild facts (provenance, risk, ownership, readiness), evaluate criteria, rescore, and update Focus. The service pushes invalidations to the UI.
3. **Auto-review.** `auto-review` criteria match events; a match enqueues one job per PR head. Admission estimates cost, reserves budget, and leases; the runner prepares a worktree and context folder and runs the engine in the sandbox; findings are stored, the PR may be raised, and Activity records the run and its cost ([ADR-0015](adr/0015-agent-cost-ledger-and-budgets.md), [ADR-0016](adr/0016-agent-sandbox-hardening.md)).
4. **Act.** A click sends an action with an action id. `actions` checks the approval policy and eligibility, posts through the connector, updates the store from the platform's response and records Activity ([ADR-0012](adr/0012-api-and-click-only-write-path.md)).

State is stored normalized and derived on change; the platform is the source of truth. Ids are ULIDs for app rows and natural keys for platform entities; user-owned rows carry `owner_id` ([data model](../specs/000-architecture-foundation/data-model.md), [ADR-0010](adr/0010-storage-ports-ids-and-migrations.md)).

## Extension points

Each is a versioned contract with a registry, a reference implementation and a contract suite ([ADR-0013](adr/0013-extension-registry-and-versioning.md)). Built-in only in v1. Drafts: [contracts/](../specs/000-architecture-foundation/contracts/).

| Extension point | Kind | First implementations |
|---|---|---|
| Source connector | code | GitHub, Azure DevOps; fake platform in tests |
| Review engine (estimate, run, usage, canary) | code | `claude -p`; later API, licensed CLI, local LLM, Azure OpenAI, PR-Agent |
| Ranking signal | code | the nine signals |
| Focus reason | code | the five reasons |
| Notification channel | code | desktop, digest |
| Settings key | code | every section's keys |
| **Fact provider** | code | facts from sync, facts, directory, conversations, metrics, review, agent-runner |
| **Criteria operator** | code | `eq`, `in`, `lte`, `glob`, `allFiles`, … |
| Urgency criterion | data (criteria kind) + code `SystemAlertSource` | the ten built-in criteria; credential expiry, worker down |
| Auto-review rule | data (criteria kind) | the five seeded rules |
| Views, groups, risk tiers, fast path, bulk pre-filters, agent detectors | data (criteria kinds) | `packs/builtin.json` |
| Theme and brand pack | data (JSON Schema) | Light, Dark, a sample client pack |

**Criteria** ([ADR-0014](adr/0014-criteria-engine.md), F17): conditions over a versioned fact catalogue, stored as settings and resolved through the scope cascade. Adding a **fact** is the code extension point; combining facts is configuration. Safety floors are code applied after criteria, AI facts can't feed risk, fast path or bulk eligibility, and no criterion can post.

**Themes** (F16): components use semantic tokens only; a pack changes the look, never what a status colour means.

## Security model

| Threat | Control | Where |
|---|---|---|
| Other websites calling the local API (CSRF, DNS rebinding) | Loopback bind only (fitness test), per-launch token, Host and Origin checks, no CORS | `service`, [ADR-0002](adr/0002-local-first-sqlite.md), [ADR-0019](adr/0019-hosted-seam.md) |
| Secrets leaking through the database, logs, exports or UI | References only; `Secret` type; logger redaction; canary scan in tests; `check:secrets` | `credentials`, `core`, [ADR-0005](adr/0005-secrets-by-reference.md), [ADR-0017](adr/0017-logging-correlation-and-activity.md) |
| A post without the user's intent | Action id bound to a click; one write path; confirmations; no criterion can post; background code has no action context | `actions`, [ADR-0012](adr/0012-api-and-click-only-write-path.md) |
| PR content steering the agent | Read, Grep, Glob only; no Bash, web or MCP; repo hooks and config not loaded; prompt fences PR text; canary gate | `agent-runner`, [ADR-0016](adr/0016-agent-sandbox-hardening.md) |
| Agent touching the user's work | Detached worktree under the worktree root; `cwd` check; clone snapshot before and after | `workspace`, [ADR-0003](adr/0003-claude-p-in-worktrees.md) |
| Billing or credential switching silently | Child env from an allowlist; billing source recorded; breaker on change; no credential fallback | `agent-runner`, [ADR-0009](adr/0009-background-operations-lifecycle.md), [ADR-0015](adr/0015-agent-cost-ledger-and-budgets.md) |
| Runaway cost or load | Estimate, reserve and settle; caps as ceilings; Pause all; battery and metered pause | [ADR-0015](adr/0015-agent-cost-ledger-and-budgets.md) |
| PAT files with loose permissions | Warn when readable by group or others | `credentials` |

The full STRIDE threat model, with a test per control, is task #108.

## Platform differences the model hides

| Concept | GitHub | Azure DevOps |
|---|---|---|
| Container | org → repo | org → project → repo |
| PR head for review | `refs/pull/<n>/head` | `refs/pull/<id>/merge` (or the source branch) |
| Changes since my last review | stored last-reviewed head SHA + content compare (range-diff when a clone exists) | iterations API |
| Code ownership | `CODEOWNERS` file | branch policy: required reviewers by path |
| Vote | approve / request changes / comment | approve, approve with suggestions, wait for author, reject |
| Merge when ready | auto-merge | auto-complete |
| Work item link | issues, `#123` | work items, `AB#123` |
| Re-run checks | Actions checks only | build policies |

Where a concept has no equivalent on one platform, the connector's capabilities say so, the fact is `unknown` there, and the UI says so.

## Every epic has an owner

| Epic | Primary sections | Also touches |
|---|---|---|
| F00 Architecture | all | `packages/contracts`, CI |
| F01 Sources and sync | sync, connectors | credentials, storage, shell |
| F02 Full queue and ranking | ranking | facts, conversations, metrics (p75), directory, criteria |
| F03 Focus | focus | ranking, facts, conversations, credentials, actions, notifications, directory |
| F04 Provenance and ownership | facts | actions, review, directory |
| F05 Readiness and PR actions | actions, facts | review (approval policy), shell |
| F06 In-app review | review | workspace, connectors, actions, agent-runner |
| F07 Conversations | conversations | actions, agent-runner |
| F08 Grouping and bulk | ranking, actions | facts (content check), criteria, agent-runner |
| F09 Agentic review | agent-runner, workspace | settings, credentials, metrics, activity |
| F10 Auto-review rules | agent-runner | criteria, focus, notifications |
| F11 Settings | settings | every section (keys) |
| F12 Credentials | credentials | connectors, workspace, focus (system item), directory |
| F13 Storage and service | storage, service | settings, activity |
| F14 Team health and pilot | metrics | sync (backfill), directory |
| F15 Notifications | notifications | actions (nudge), focus |
| F16 Theming | theming | shell, settings, service |
| F17 Views and criteria | criteria | facts, ranking, focus, agent-runner, actions |
| F18 App shell | shell | theming, every section's screens |

Behaviour with no epic yet: teams and identity (`directory`), the Activity view (`activity`), the diagnostics bundle (`service`). See owner decisions 6 and 9.

## Repository layout (after the M0 scaffold)

```
AGENTS.md  CLAUDE.md  CONTRIBUTING.md  ROADMAP.md  README.md
sections.json           the section manifest
ecosystem.config.cjs    PM2 apps
packages/core/          ids, Clock, logger, Secret, Registry, Principal
packages/contracts/     extension-point interfaces, versions, contract test kits
packages/shared/        API schema and typed client, DTOs, export schemas
server/src/sections/    one folder per section
server/src/bin/         service, worker, dev, prdash launcher
web/src/                shell/, theme/, sections/
e2e/<section>/          Playwright suites, tests tagged @AC-Fnn-x.y
fixtures/               recorded GitHub and ADO responses, fixture repos, seed DB
packs/                  built-in criteria
docs/                   vision, architecture, development model, features/, adr/, learn/, practices/
skills/                 agent skills, one folder per area
scripts/                checks and tooling
.github/                templates and workflows
```

## Decisions

[ADR index](adr/README.md). Stack: [0001](adr/0001-tech-stack.md). Local-first: [0002](adr/0002-local-first-sqlite.md). Worktrees: [0003](adr/0003-claude-p-in-worktrees.md). No auto-post: [0004](adr/0004-never-auto-post.md). Secrets: [0005](adr/0005-secrets-by-reference.md). Scope cascade: [0006](adr/0006-settings-scope-cascade.md). Sections: [0007](adr/0007-sections-and-dependency-rule.md). Processes: [0008](adr/0008-process-model-and-job-queue.md). Background work: [0009](adr/0009-background-operations-lifecycle.md). Storage: [0010](adr/0010-storage-ports-ids-and-migrations.md). Events: [0011](adr/0011-change-event-pipeline.md). Writes: [0012](adr/0012-api-and-click-only-write-path.md). Extensions: [0013](adr/0013-extension-registry-and-versioning.md). Criteria: [0014](adr/0014-criteria-engine.md). Cost: [0015](adr/0015-agent-cost-ledger-and-budgets.md). Sandbox: [0016](adr/0016-agent-sandbox-hardening.md). Logging and Activity: [0017](adr/0017-logging-correlation-and-activity.md). Testing: [0018](adr/0018-testing-by-section-and-ac-traceability.md). Hosted seam: [0019](adr/0019-hosted-seam.md). Packaging: [0020](adr/0020-packaging-upgrades-and-versioning.md).
