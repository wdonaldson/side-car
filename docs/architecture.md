# Architecture

Status: **Accepted** (owner, 2026-12-16; see [ADR-0007](adr/0007-sections-and-dependency-rule.md)), from the F00 plan ([specs/000-architecture-foundation/plan.md](../specs/000-architecture-foundation/plan.md)). Binding with [ADR-0001](adr/0001-tech-stack.md) and ADRs [0007–0022](adr/README.md), all Accepted. Open questions: [owner decisions](../specs/000-architecture-foundation/owner-decisions.md).

## Context

One developer, one machine. PR Review Dash runs locally with the user's own credentials, clones and AI engine. Nothing is hosted.

```mermaid
C4Context
    title PR Review Dash: system context

    Person(reviewer, "Reviewer", "Reviews pull requests on their own machine, with their own credentials")

    Enterprise_Boundary(machine, "The user's machine") {
        System(prdash, "PR Review Dash", "One ranked queue, Focus, in-app review and agentic pre-review; one local service and one SQLite file")
        System_Ext(clones, "Local clones and worktree root", "The user's git repositories; one detached worktree per reviewed PR")
        System_Ext(secrets, "Credential stores", "OS keychain, PAT and SSH key files, gh and az logins; referenced, never copied")
    }

    System_Ext(github, "GitHub", "github.com, Enterprise Cloud and Server")
    System_Ext(ado, "Azure DevOps", "Services and Server")
    System_Ext(engine, "AI engine", "claude -p by default; other engines behind one interface")

    Rel(reviewer, prdash, "Reviews with", "browser, loopback only")
    Rel(prdash, github, "Reads PRs; posts only on a click", "HTTPS")
    Rel(prdash, ado, "Reads PRs; posts only on a click", "HTTPS")
    Rel(prdash, clones, "Fetches PR refs; creates and removes worktrees", "git")
    Rel(prdash, secrets, "Reads a credential at the moment of use")
    Rel(prdash, engine, "Runs an advisory review in a worktree", "child process")
```

## Containers and processes

```mermaid
C4Container
    title PR Review Dash: containers

    Person(reviewer, "Reviewer")

    System_Boundary(prdash, "PR Review Dash") {
        Container(web, "Web app", "React, Vite", "Queue, Focus, review, settings; sees only packages/shared")
        Container(service, "prdash-service", "Node 22, Fastify", "Loopback API with launch token and Host/Origin checks; user writes; enqueues jobs; tails change events to the WebSocket")
        Container(worker, "prdash-worker", "Node 22", "Scheduler, sync, event consumers, criteria, agent runs, digest, housekeeping")
        ContainerDb(db, "SQLite file", "better-sqlite3, WAL", "job, change_event, cost_ledger, activity, worker_heartbeat, cache; the only channel between service and worker")
        Container(launcher, "prdash launcher", "Node, PM2", "start, stop, open, pause, resume, logs, diag, autostart")
    }

    System_Ext(github, "GitHub", "REST and GraphQL")
    System_Ext(ado, "Azure DevOps", "REST")
    System_Ext(git, "git and worktrees", "Clones and one detached worktree per PR")
    System_Ext(engine, "AI engine", "claude -p in the worktree, sandboxed")

    Rel(reviewer, web, "Uses")
    Rel(web, service, "HTTP and WebSocket", "loopback")
    Rel(service, db, "Reads; enqueues jobs; user writes")
    Rel(worker, db, "Leases jobs; appends change events")
    Rel(launcher, service, "Starts under PM2")
    Rel(launcher, worker, "Starts under PM2")
    Rel(worker, github, "Polls", "HTTPS")
    Rel(worker, ado, "Polls", "HTTPS")
    Rel(service, github, "Posts after a click", "HTTPS")
    Rel(service, ado, "Posts after a click", "HTTPS")
    Rel(worker, git, "Fetches; creates worktrees")
    Rel(worker, engine, "Spawns a fresh process per run")
```

- **PM2** runs two apps in fork mode, one instance each: `prdash-service` and `prdash-worker` ([ADR-0008](adr/0008-process-model-and-job-queue.md)). Foreground mode, `npm start` or `prdash run` with no pull request, runs both in one process without PM2 (`prdash run <pr>` queues one manual review).
- **SQLite is the only channel** between them: the service enqueues jobs; the worker writes change events; the service tails the event log every 250 ms and pushes invalidations over the WebSocket.
- **Background work** (sync, auto-reviews, digest, cleanup) has its own lifecycle: start at login (opt-in), single instance, catch-up after sleep, Pause all, drain on upgrade, cleanup on start, heartbeat banner ([ADR-0009](adr/0009-background-operations-lifecycle.md)). Nothing unattended ever posts.

## Sections

The app is 22 **sections**. Each owns its code, its data, its tests, its proof suite and its log namespace `prdash:<section>:<component>` (constitution X, XI). `sections.json` (repo root, from the M0 scaffold) is the machine copy of this table; `check:sections` fails if they differ. `core` (ids, Clock, logger, `Secret`, Registry, `Principal`) is a shared package, not a section.

Each section has the same shape: `domain/` (pure, test-first), `app/` (use cases, consumers, job handlers), `adapters/` (I/O), `api/` (routes), `index.ts` (its only public surface). Its screens are in `web/src/sections/<section>/`, its e2e tests in `e2e/<section>/`.

| Tier | Section | Responsibility | Owns (data) | Epics | May depend on | Test-first scope | Proof suite | Log namespace |
|---|---|---|---|---|---|---|---|---|
| 1 | `storage` | SQLite, migrations, backup, retention, job queue and event log | schema, `meta`, `job`, `change_event`, cursors | F13, F00 | core | migration runner, retention | `e2e/storage` | `prdash:storage` |
| 1 | `credentials` | Credential references, read at use, test, expiry, permissions | `credential_ref`, `credential_status` | F12 | storage, ui | expiry, permissions, `Secret` | `e2e/credentials` | `prdash:credentials` |
| 1 | `settings` | Key registry, scope tree, resolver, overrides, export | `setting_override` | F11 | storage | resolver (property tests), `min` combine | `e2e/settings` | `prdash:settings` |
| 1 | `criteria` | Criteria engine: facts catalogue, validator, evaluator, explanations, packs | criteria (a settings collection, `criteria.items`), `criterion_version`, `criterion_seen` | F17 | settings, storage, ui | operators, three-valued logic, floors, strata | `e2e/criteria` | `prdash:criteria` |
| 1 | `activity` | What the app did and why; the Activity view; the History read model (closed PRs the user took part in, from the interaction record, kept for a retention period) | `activity_entry`, `closed_pr`, `pr_interaction` | F00-8.5, F02 (US7), F13 (US4; owner decision 9) | storage, ui | entry rendering, no-secret rule | `e2e/activity` | `prdash:activity` |
| 2 | `connectors` | GitHub and Azure DevOps behind one contract; write port for `actions` only | none (recordings) | F01 | credentials | mapping (record first) | integration (contract suite) | `prdash:connectors` |
| 2 | `workspace` | Clone discovery, PR refs, detached worktrees, range-diff, cleanup | `clone`, `worktree` | F09, F06 | credentials, settings, storage | path checks, cleanup policy | integration (real git) | `prdash:workspace` |
| 3 | `sync` | Polling, budgets, offline cache, normalization, change events | PR cache, `sync_cursor`, `rate_budget` | F01 | connectors, credentials, settings, storage, ui | dedupe, ordering, replay, budgets | `e2e/sync` | `prdash:sync` |
| 4 | `directory` | People, accounts per source, "me", teams, load | `platform_account`, `person`, `team` | F01 (US6), F02 (US6), F03, F04, F14 (owner decision 6) | sync, settings, storage, ui | identity linking | `e2e/directory` | `prdash:directory` |
| 4 | `facts` | Snapshot builder: provenance, risk, ownership, readiness, content check | `pr_facts` (derived) | F04, F05, F08, F02, F03 (ownership matching) | sync, directory, criteria, settings, storage, ui | CODEOWNERS/path-policy matching, file kinds | `e2e/facts` | `prdash:facts` |
| 4 | `conversations` | Threads, whose-turn, replies waiting on me | derived thread state | F07 | sync, directory, facts, storage, ui | whose-turn | `e2e/conversations` | `prdash:conversations` |
| 4 | `metrics` | p75, flow metrics, acted-on rate, export | `metric_sample`, `baseline` | F14, F02 (p75) | sync, directory, storage | business hours, p75, coverage | `e2e/metrics` | `prdash:metrics` |
| 5 | `agent-runner` | Engines, sandbox, canary, queue admission, cost ledger, findings, auto-review triggers | `review_run`, `finding`, `cost_ledger`, `prompt_preset` | F09, F10 | workspace, facts, criteria, settings, credentials, activity, storage | estimates, caps, reservations, parsing, trigger matching | `e2e/agent-runner` | `prdash:agent-runner` |
| 5 | `review` | Diff assembly, viewed marks, since my last review, drafts, approval policy | `viewed_mark`, `review_mark`, `draft` | F06, F05 | workspace, connectors (read), facts, agent-runner, settings, storage, ui | approve unlock, viewed reset | `e2e/review` | `prdash:review` |
| 6 | `ranking` | Signals, score and "why", views and groups, search; the Full queue screen | derived scores (computed on read, no table), `search_doc` (derived FTS5 index) | F02, F08 | connectors, sync, facts, conversations, agent-runner, metrics, directory, criteria, settings, ui | signals, AI raise-only clamp | `e2e/ranking` | `prdash:ranking` |
| 6 | `focus` | Focus reasons, Critical, snooze, hide, Not me, away | `snooze`, `hide`, `follow_up`, `away_state`, `away_route` | F03 | ranking, review, conversations, facts, credentials, criteria, settings, storage, ui | reasons, urgency order, snooze wake | `e2e/focus` | `prdash:focus` |
| 6 | `actions` | **The only write path**: action ids, confirmations, PR actions, bulk | `action`, `action_batch`, `action_result` | F05, F08, posts for F03, F04, F07, F15 | connectors (write), review, facts, directory, settings, activity, storage, ui | eligibility, cap of 5, stale head | `e2e/actions` | `prdash:actions` |
| 7 | `notifications` | Digest, opt-in alerts, quiet hours, nudge eligibility | `notification_log`, `nudge_log` | F15 | focus, actions, settings, storage, activity | once per event, nudge eligibility | `e2e/notifications` | `prdash:notifications` |
| 7 | `sample` | Sample data: an in-memory world seeded from a pack of made-up PRs, served read-only under `/sample` | none (a committed pack; nothing written) | F18 | storage | pack allow-list, whole-week rebase, GET-only, never real | `e2e/sample` | `prdash:sample` |
| 7 | `service` | Loopback server, token, Host/Origin, routes, version, diagnostics bundle | launch token (file, not DB) | F13, F00 | every section (composition) | token, Host and Origin checks | `e2e/service` | `prdash:service` |
| web | `ui` | The interface primitives: Button, Tag, Tooltip, Popover, Menu, Sheet, ConfirmDialog, CardList, SplitView, states, icons and the layout hooks, with their stories | none | F00 | (nothing: it imports neither the shell, the theme nor a section) | focus order, resizing math, placement | `e2e/ui` | `prdash:ui` |
| web | `theming` | Tokens, Light/Dark/System, brand packs, contrast | pack reference (a setting) | F16 | shared | pack validation, contrast | `e2e/theming` (pixel diffs) | `prdash:theming` |
| web | `shell` | Frame, navigation stack, keyboard model, system states | none | F18 | ui, theming, shared | navigation stack, key routing | `e2e/shell` | `prdash:shell` |

Namespace examples: `prdash:sync:scheduler`, `prdash:agent-runner:cost`, `prdash:workspace:worktree`, `prdash:storage:migrate`, `prdash:service:http`, `prdash:web:focus`.

### Ranking's ports and the search index

`ranking` reads and searches through ports, so the queue runs on fixture data in development and tests and on the cache in the product with no screen change (F02 FR-011).

| Port | Defined in | Implemented by | Note |
|---|---|---|---|
| `QueueReadPort` | `ranking` (`server/src/sections/ranking/domain/queue.ts`) | the dev fixture now; the cache adapter (F02 T020) later | `list(who)` hands over every open PR of the user as a `QueueRecord`: the row, the facts the views read, extra search text. `createQueue({ port, settings })` then selects a view, filters, scores with the weights and default p75 in force (through the settings resolver, on every read), orders (score, longer wait, lower number), counts and pages. Read-only. |
| `SearchIndex` | `packages/contracts` (`search-index.ts`, versioned) | `storage` (`sqlite-search-index.ts`) | The query port for `search_doc`. `search` takes plain words, never search syntax; `refresh` re-reads touched PRs from the cache; `rebuild` drops and rebuilds from the cache. |

The index is one derived FTS5 table, `search_doc` (title, repo, number, author, work item, comment text), one row per open PR keyed by `pr_key`. `storage` owns the migration and the adapter, `ranking` owns the query port and the consumer, so the dependency rule holds: `ranking` never imports `storage`. The `search-index` change-event consumer (`ranking`) re-reads each PR an event touches; the worker runs `catchUpSearchIndex` on a recurring job, which builds the whole index from the cache on its first run and then follows the event log, moving its cursor only after a batch is done. A search covers all open PRs, not only the current view. A PR's text is hostile input: it is indexed as text, never executed, and never logged (`prdash:ranking:search-index` logs counts only). Weights and the default p75 are Global settings (`ranking.weight*`, `ranking.defaultP75Hours`), read only through the resolver.

### Component view

Each box is a section; the arrows are the `dependsOn` edges of `sections.json` between tiers (a section may import any lower tier, and the same-tier edges drawn). Every section also imports `core`, `contracts` and `shared` as its tier allows, and nothing imports `service`, which composes the rest. The exact list for each section is the "May depend on" column above.

```mermaid
flowchart TB
    subgraph T7["Tier 7: composition and delivery"]
        notifications
        service
    end
    subgraph T6["Tier 6: decide and act"]
        ranking
        focus
        actions
    end
    subgraph T5["Tier 5: review and agents"]
        agent-runner
        review
    end
    subgraph T4["Tier 4: derived facts"]
        directory
        facts
        conversations
        metrics
    end
    subgraph T3["Tier 3: sync"]
        sync
    end
    subgraph T2["Tier 2: platforms and workspace"]
        connectors
        workspace
    end
    subgraph T1["Tier 1: foundations"]
        storage
        credentials
        settings
        criteria
        activity
    end
    subgraph WEB["Web (sees only shared)"]
        shell
        theming
    end
    PKG["packages: core, contracts, shared"]

    T7 -->|imports lower tiers| T6
    T6 --> T5
    T5 --> T4
    T4 --> T3
    T3 --> T2
    T2 --> T1
    T1 --> PKG
    focus --> ranking
    review --> agent-runner
    facts --> directory
    conversations --> directory
    conversations --> facts
    metrics --> directory
    credentials --> storage
    settings --> storage
    activity --> storage
    criteria --> settings
    criteria --> storage
    shell --> theming
    theming --> PKG
    shell --> PKG
```

The tiers are drawn as groups because each section depends on a different subset of the tiers below it; the table lists them one by one. [ADR-0007](adr/0007-sections-and-dependency-rule.md).

### The shell's keys, confirmations, toasts and drafts

Four small pieces carry the behaviour every screen shares (F18). A section uses them and never builds its own.

| Piece | Where | What it does and why it is one thing |
|---|---|---|
| Shortcut table | `web/src/shell/app/shortcut-table.ts` | Every key the app answers to, as `{ screen, keys, label, available }`. The `?` list and the footer hints read it, so what the app does and what it says it does cannot drift. The shell owns the rows that work everywhere; a screen adds its own while it is mounted (`registerShortcuts`) and a row that does nothing yet is listed with its reason. |
| Key routing and the Esc ladder | `web/src/shell/app/keys.ts`, `esc-layers.ts` | A single-key shortcut acts only when focus is not on something with keys of its own; Enter is never a shortcut. Esc closes the innermost thing first (a menu or dialog, which close themselves, then a composer, the search text, a multi-selection) and goes Back last. A composer registers as a layer with `useEscLayer`. |
| `ConfirmDialog` | `web/src/ui/ConfirmDialog.tsx` | The one confirmation: a `Sheet` with the action-named button focused first, Cancel beside it, focus trapped and returned to the opener. Approve, merge and delete confirm through it; it never confirms by itself. |
| `Toast` | `web/src/ui/Toast.tsx` | The one undo toast for a reversible action that has already happened (`useToast().show`, one at a time, six seconds). An irreversible action asks first with `ConfirmDialog` instead. |
| `useDraft` | `web/src/shell/useDraft.ts` | A comment being typed, kept in memory under its place and anchor so leaving a review and coming Back returns it. It is never written to browser storage and never sent anywhere (ADR-0004), and Esc on a composer with text asks "Discard?" through `ConfirmDialog`. |

`ConfirmDialog` and `Toast` are in `ui` (tier web, imports no section); the table, the key routing and `useDraft` are in `shell`, which sections reach through the screen seam and the shell's exports, not by importing its files.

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
| Urgency criterion | data (criteria kind) + code `SystemAlertSource` | the nine urgency criteria in the built-in pack, plus the credential-expiry system alert; worker down |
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
| Runaway cost or load | Estimate, reserve and settle; caps as ceilings; Pause all | [ADR-0015](adr/0015-agent-cost-ledger-and-budgets.md) |
| PAT files with loose permissions | Warn when readable by group or others | `credentials` |

The full STRIDE threat model, with a control and a test id per threat and the structural controls for principles IV and V, is in the [threat model](security/threat-model.md); `npm run check:docs` checks it.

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

## The neutral PR model and connector errors

Connectors map every platform response to one neutral model, defined as types in `packages/contracts/src/source-connector.ts` (contract 2.0.0) and as closed schemas in `server/src/sections/connectors/domain/model.ts`. A connector validates what it mapped with those schemas before handing it on, so a platform quirk fails at the connector with the path of the bad field (never its value), and a field the contract does not name is refused rather than passed on.

| Type | What it holds |
|---|---|
| `PullRequest`, `PullRequestDetail` | Identity (`prKey` plus the platform's stable id), state, draft, author, refs, head sha, platform times, labels; the detail adds the lists below |
| `Thread`, `Comment` | Review and PR-level conversations with resolved and outdated flags; text is untrusted and stored as given |
| `Reviewer`, `Vote` | Who was asked (account, team or group; required or not) and what they voted, as a neutral value plus the platform's own, flagged `stale` when cast on an older revision |
| `Check`, `PolicyRequirement` | Checks with the revision they ran on; merge requirements with state and path filters (branch protection, branch policies) |
| `Iteration`, `ChangedPath` | A head sha (GitHub) or an iteration (Azure DevOps), and the files changed on it |
| `WorkItemLink` | Linked issues or work items |
| `InvolvementHit` | A PR the user is involved in and why (review requested, team, author, mentioned, code owner) |
| `IdentityDto`, `TeamDto`, `OwnershipRule` | Who the credential is (email and whether it is verified, whether groups are readable), teams or groups, CODEOWNERS or path-policy rules in order |

Where a platform lacks a concept the field is absent, not guessed, and the capabilities say so. Connectors throw `ConnectorFailure` (`server/src/sections/connectors/domain/errors.ts`), whose `code` is `rate-limited` (with `retryAt`), `no-access`, `sso-required`, `unauthorized`, `not-found`, `unreachable` or `unsupported`; sync reads the code and never parses a message. A failure's message is written for a person and scrubbed of the credentials it was told about and of anything token-shaped. The contract kit (`packages/contracts/src/source-connector.kit.ts`) runs these shape checks against every registered connector.

## Every epic has an owner

| Epic | Primary sections | Also touches |
|---|---|---|
| F00 Architecture | all | `packages/contracts`, CI |
| F01 Sources and sync | sync, connectors | credentials, storage, shell |
| F02 Full queue and ranking | ranking | facts, conversations, metrics (p75), directory, criteria; activity (History, US7) |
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

### Behaviour that had no home epic

Decided on 2026-12-16 ([owner decisions](../specs/000-architecture-foundation/owner-decisions.md) 6 and 9, issues #143, #154, #155, #156):

| Behaviour | Section | Home epic |
|---|---|---|
| Identity: who the user is on each source, and one person across platforms | `directory` | F01 (US6) |
| App teams spanning platforms, seeded from platform teams and groups | `directory` | F02 (US6) |
| The Activity log and its view | `activity` | F13 (US4) |
| The diagnostics bundle | `service` (with `activity` for the entries) | F13 (US4, AC-F13-4.3) |

### Every AC has an owner

[docs/architecture/ac-owners.md](architecture/ac-owners.md) maps every acceptance criterion of F01 to F18 to the section that owns it (AC-F00-1.2). `npm run check:docs` fails when an AC has no owning section; `npm run ac-owners:refresh` rebuilds the file from the epics on GitHub.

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
web/src/                shell/, ui/, theme/, sections/
e2e/<section>/          Playwright suites, tests tagged @AC-Fnn-x.y
fixtures/               recorded GitHub and ADO responses, fixture repos, seed DB
packs/                  built-in criteria
docs/                   vision, architecture, development model, features/, adr/, learn/, practices/
skills/                 agent skills, one folder per area
scripts/                checks and tooling
.github/                templates and workflows
```

## Quality attributes

Performance and memory budgets, offline behaviour, the accessibility baseline and local logging, each with its named check: [quality-attributes.md](architecture/quality-attributes.md).

## Decisions

[ADR index](adr/README.md). Stack: [0001](adr/0001-tech-stack.md). Local-first: [0002](adr/0002-local-first-sqlite.md). Worktrees: [0003](adr/0003-claude-p-in-worktrees.md). No auto-post: [0004](adr/0004-never-auto-post.md). Secrets: [0005](adr/0005-secrets-by-reference.md). Scope cascade: [0006](adr/0006-settings-scope-cascade.md). Sections: [0007](adr/0007-sections-and-dependency-rule.md). Processes: [0008](adr/0008-process-model-and-job-queue.md). Background work: [0009](adr/0009-background-operations-lifecycle.md). Storage: [0010](adr/0010-storage-ports-ids-and-migrations.md). Events: [0011](adr/0011-change-event-pipeline.md). Writes: [0012](adr/0012-api-and-click-only-write-path.md). Extensions: [0013](adr/0013-extension-registry-and-versioning.md). Criteria: [0014](adr/0014-criteria-engine.md). Cost: [0015](adr/0015-agent-cost-ledger-and-budgets.md). Sandbox: [0016](adr/0016-agent-sandbox-hardening.md). Logging and Activity: [0017](adr/0017-logging-correlation-and-activity.md). Testing: [0018](adr/0018-testing-by-section-and-ac-traceability.md). Hosted seam: [0019](adr/0019-hosted-seam.md). Packaging: [0020](adr/0020-packaging-upgrades-and-versioning.md). No telemetry: [0021](adr/0021-no-telemetry.md). Mocks and Storybook: [0022](adr/0022-mock-platforms-engine-and-storybook.md). UI primitives section: [0023](adr/0023-ui-primitives-section.md). Sample data world: [0024](adr/0024-sample-data-world.md). Files every PR edits, one file per contribution: [0025](adr/0025-hotspot-files-one-file-per-contribution.md).
