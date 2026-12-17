**Feature F00** · Architecture foundation · **Milestones:** M0 (before any feature work) · **Priority:** P0

> **This epic is the source of truth for the feature's scope.** Its sub-issues are the outstanding work. Build it with spec-kit: `/speckit-github-pull 101` ([how](https://github.com/wdonaldson/side-car/blob/main/docs/development-model.md#from-epic-to-code-spec-kit)). Change scope here first; acceptance-criterion IDs never change meaning.

## Problem

PR Review Dash will grow: more platforms (GitLab, Bitbucket, ADO Server), more review engines, more rules, views, notification channels, themes for different clients and, later, a shared team service. If the first features are built before the architecture is settled, every later addition becomes a change across the codebase, and the safety rules (no secrets stored, nothing posted without a click, the user's checkout untouched) end up enforced by convention instead of structure. This feature settles the architecture first, so M1 starts on a foundation designed for growth and extension.

## User stories

- **US1 (P1) As a contributor**, I can read one architecture document and know the modules, their boundaries, which way dependencies go and where my change belongs.
- **US2 (P1) As a contributor adding a platform, engine, rule, signal, criterion, reason, channel or theme**, I implement one versioned contract and register it; nothing else in the codebase changes.
- **US3 (P1) As the owner**, every significant decision (stack, storage, API, events, packaging) is an accepted ADR with the options considered.
- **US4 (P1) As a security reviewer**, I can read the threat model and see, for each threat, the structural control and the test that proves it.
- **US5 (P2) As a contributor**, CI fails my PR if it breaks a module boundary, reads a raw setting, or logs a secret, so the architecture can't erode quietly.
- **US7 (P1) As a developer**, I install and run the tool on my own machine with nothing hosted: no shared server, service account or central database.
- **US8 (P1) As a contributor**, I know my section: what it owns, its test-first scope, its Playwright suite, its log namespace; and the gate runs only what my change touches.
- **US9 (P1) As a user running auto-reviews**, the service and the background worker keep running and recover after a crash or restart, and I can see what they did and what it cost.
- **US6 (P2) As a user upgrading**, my settings, drafts and history survive every version, and I can tell which version I run.

## Visuals

No screens: this feature produces the architecture, ADRs, contracts and CI checks. Its diagrams live in `docs/architecture.md`.

## Behaviour

The feature produces decisions, documents, contracts and checks, not user-facing screens. It is pulled through spec-kit like any feature: `/speckit-github-pull` on this epic, then `/speckit-plan` produces the architecture (research, data model, contracts) and `/speckit-tasks` the slices below.

- **Architecture overview** (`docs/architecture.md`): C4 context, container and component views; module list with responsibilities; the dependency rule (UI → API → domain → ports; adapters depend inward); where state lives.
- **Extension points**, each a versioned contract with a registry, a reference implementation and a contract test suite:
  | Extension point | Contract | First implementations |
  |---|---|---|
  | Source connector | read PRs, threads, checks, owners; write votes, comments, merges | GitHub, Azure DevOps |
  | Review engine | run in a worktree, return findings JSON | `claude -p`; later API, licensed CLI, local LLM, Azure OpenAI, PR-Agent |
  | Auto-review rule | trigger on change events, decide run and raise | the five seeded rules |
  | Ranking signal | score contribution with an explanation | the nine signals |
  | Urgency criterion | is this PR critical, at what urgency, why | the ten criteria |
  | Focus reason | is this PR in Focus for this user, why | the five reasons |
  | Notification channel | deliver a digest or alert | desktop, digest; later Teams, Slack |
  | Theme and brand pack | design tokens (colour, type, radius) and brand assets, validated | Light, Dark, a sample client pack (F16) |
  | Settings key | type, default, scopes, Global-only flag | the settings registry |
- **Change-event pipeline**: sync emits normalized, idempotent change events; ranking, Focus, urgency, auto-review and metrics consume them. Ordering, replay and deduplication are specified.
- **Server–web API**: one typed, versioned contract with a generated client; every write carries an action id tied to a user click (principle IV).
- **Storage**: domain model, schema v1, migration and backup strategy, retention.
- **Security architecture**: threat model (STRIDE) for the loopback server, credentials, worktrees and agent runs, prompt injection and the UI; each threat mapped to a control and a test.
- **Quality attributes**: performance budgets, offline behaviour, rate-limit budgets, accessibility baseline, local observability (logs without secrets, a diagnostics bundle).
- **Testing architecture**: fixture data set, recorded platform responses, contract suites per extension point, UI screenshot tests, property tests for the settings resolver.
- **Packaging and versioning**: how users install, run and update; semantic versions for the app, contracts and schema; compatibility policy.
- **Fitness functions in CI**: dependency-rule check, no raw settings reads, no secrets in logs or the database, contract suites for every registered implementation.

## Acceptance criteria

### US1 Architecture overview
- [ ] **AC-F00-1.1** **Given** a contributor new to the repo, **when** they open `docs/architecture.md`, **then** it shows context, container and component diagrams, lists every module with its responsibility and allowed dependencies, and links each decision to its ADR.
- [ ] **AC-F00-1.2** **Given** any feature epic (F01 onward, including any added later), **when** it is traced to the component view, **then** every behaviour in it has an owning module (no orphan behaviour), recorded in a table in the overview.

### US2 Extension points
- [ ] **AC-F00-2.1** **Given** the nine extension points above, **when** the contracts are published, **then** each has a versioned interface, a registry, a reference implementation and a contract test suite in the repo.
- [ ] **AC-F00-2.2** **Given** a sample "fake platform" connector in the test tree, **when** it is registered, **then** its PRs appear in the queue and Focus with no code changed outside the connector and its registration.
- [ ] **AC-F00-2.3** **Given** a sample review engine and a sample urgency criterion, **when** each is registered, **then** it runs through the same path as the built-in ones and its contract suite passes.
- [ ] **AC-F00-2.4** **Given** a contract changes incompatibly, **when** its version is not bumped, **then** CI fails. Until v0.1 is released this applies to data schemas only; an internal code contract needs an updated baseline but no version bump. *(owner, 2026-12-17)*

### US3 Decisions
- [ ] **AC-F00-3.1** **Given** the decisions on stack, storage, API, event pipeline, packaging and extension loading, **when** the feature is done, **then** each is an ADR with status Accepted, the options considered and the consequences.
- [ ] **AC-F00-3.2** **Given** wdonaldson/side-car#17 (tech stack), **when** it closes, **then** ADR-0001 is Accepted and the scaffold (#18) is unblocked.

### US4 Security
- [ ] **AC-F00-4.1** **Given** the threat model, **when** a reviewer reads it, **then** every STRIDE category is covered for the loopback server, credentials, worktrees and agent runs, PR content and the UI, and each threat names its control and the test that proves it.
- [ ] **AC-F00-4.2** **Given** the controls for principles IV and V, **when** the design is reviewed, **then** each is enforced structurally (a type, a boundary or a single code path), not only by convention.

### US5 Fitness functions
- [ ] **AC-F00-5.1** **Given** a PR where the UI imports a connector directly, **when** CI runs, **then** the dependency-rule check fails and names the import.
- [ ] **AC-F00-5.2** **Given** a PR that reads a setting without the resolver, or writes a value shaped like a token to a log or the database, **when** CI runs, **then** it fails.
- [ ] **AC-F00-5.3** **Given** a PR that adds a literal colour, font or radius to UI code instead of a design token, **when** CI runs, **then** it fails and names the token to use.

### US6 Upgrades and versions
- [ ] **AC-F00-6.1** **Given** the packaging decision, **when** a user installs and later upgrades, **then** the documented path keeps settings, drafts and history, takes a backup before migrations, and shows the running version in Settings.
- [ ] **AC-F00-6.3** **Given** the packaging decision, **when** a developer installs the tool, **then** it runs entirely on their machine with their own credentials, and no feature requires a hosted or shared component.
- [ ] **AC-F00-6.2** **Given** the quality attributes, **when** they are published, **then** each budget (for example 500 PRs re-render under 100 ms; a 2,000-file diff opens under 2 s) has a named automated check.

- [ ] **AC-F00-2.5** **Given** views, urgency criteria, auto-review triggers and bulk pre-filters, **when** designed, **then** they are data evaluated by one criteria engine over a documented fact catalogue (F17); adding a fact is the code extension point, and safety floors stay in code.

### US8 Sections, tests and logs
- [ ] **AC-F00-8.1** **Given** `docs/architecture.md`, **when** read, **then** it lists every section with its responsibility, owned data, epics served, allowed dependencies, test-first scope, Playwright suite and log namespace.
- [ ] **AC-F00-8.2** **Given** a PR that touches one section, **when** `npm run ci` runs, **then** only that section's unit and e2e tests (plus shared contracts) run, and the gate finishes within the budget set in the plan.
- [ ] **AC-F00-8.3** **Given** e2e tests tagged with AC IDs, **when** the traceability report runs, **then** it lists every AC of every pulled feature with its tests and status, and flags ACs with none.
- [ ] **AC-F00-8.4** **Given** the logger, **when** any section logs, **then** entries are structured, carry the section namespace and correlation id, and a test proves secrets are redacted.
- [ ] **AC-F00-8.5** **Given** the Activity log design, **when** a sync, an agent run or a post happens, **then** the user can see what happened, why, which click caused a post, and what a run cost.

- [ ] **AC-F00-8.6** **Given** the web shell, **when** the M1 scaffold lands, **then** fluid layout primitives (app frame, split view, sheet, card list) and fluid type and spacing tokens exist, every UI section's Playwright suite runs at phone (390), tablet (768) and desktop (1440) viewports, and a CI check fails on fixed-width layout containers outside the primitives.

### US9 Background running
- [ ] **AC-F00-9.1** **Given** the repo's PM2 config, **when** started, **then** it runs the service and the background worker, restarts either on a crash, and keeps rotated logs.
- [ ] **AC-F00-9.2** **Given** the worker is killed mid-run, **when** PM2 restarts it, **then** leased jobs are recovered or re-queued exactly once, and no run is double-billed.
- [ ] **AC-F00-9.3** **Given** the agent-cost design, **when** published, **then** every engine reports usage through one interface, estimates before running, records actuals after, and budgets are enforced before a run starts.
- [ ] **AC-F00-9.4** **Given** the background operations design, **when** the app's UI is closed, the machine sleeps and wakes, the credential store is locked, or the app is upgraded mid-run, **then** jobs wait or resume with a stated reason, missed work is coalesced (no stampede), only one instance runs jobs, orphaned processes and worktrees are cleaned on start, and the user can pause everything from the UI or the command line.
- [ ] **AC-F00-9.5** **Given** active hours (Global default US Eastern, Mon–Fri 06:00–20:00, overridable by source, org/project or repo), **when** the clock is outside the resolved window, **then** the worker makes no GitHub or Azure DevOps calls and starts no auto-review on its own, a run already started finishes, manual actions still work, and exactly one catch-up sync runs when the window opens.

## Edge cases

- Phase 1 is a standalone tool per developer (constitution, Constraints). A future hosted mode must fit without breaking it: the architecture names the seam where it would attach, and nothing is built for it now.
- Engines or connectors loaded from outside the repo (plugins): decide whether v1 allows them; if yes, how they are sandboxed and signed.
- Offline start with an expired credential: the app still opens from cache and says what is stale.

## Success measures

- **SC-F00-1** Adding the sample connector, engine and criterion touches only their own folders and registrations (measured by the diff).
- **SC-F00-2** Every M1 issue names the module it changes, and none needs an architecture decision that isn't already an ADR.
- **SC-F00-3** No M1–M2 PR is blocked by an architecture question (count of `needs-decision` issues with `area:infra`).

## Out of scope

Building the features themselves; the scaffold and CI gate are M0 issues that depend on these decisions.

## Open questions

- Plugins loaded from outside the repo in v1, or only built-in implementations? Proposed: built-in only in v1; the contracts allow it later.
- Desktop shell (a packaged app) or `npx`/a local server with the browser? Proposed: decide in the packaging ADR.

## Slices

The sub-issues of this epic deliver it; each names the acceptance criteria it covers. The owner closes the epic when every sub-issue is closed and converge reports Converged.

## Execution (spec-kit)

<!-- speckit:execution:start -->
### Execution

- **Spec:** [spec.md](https://github.com/wdonaldson/side-car/blob/main/specs/000-architecture-foundation/spec.md) (28 ACs) · **Plan:** [plan.md](https://github.com/wdonaldson/side-car/blob/main/specs/000-architecture-foundation/plan.md) · **Tasks:** [tasks.md](https://github.com/wdonaldson/side-car/blob/main/specs/000-architecture-foundation/tasks.md) (on `main`)
- **Tasks:** 81 in 14 phases; 79 done, 2 open (T034, T073), each linked to an issue. Bugs open: 0.
- **Converge (2026-12-17, round 4):** **no new gaps; not Converged only because two tasks wait on later features.** 27 of 28 ACs have a proof on `main`; AC-F00-2.2 waits on the F02 Full queue and F03 Focus screens (T073, #264), and T034 (#145) waits on F01. T079 (#350), T080 (#351) and T081 (#360) are merged and hold. Report: wdonaldson/side-car#401.
- **Next:** T073 and T034 follow their features (F02/F03, F01). Run `/speckit-converge` again after they land, or the owner accepts "converged except items blocked on later features".
- **Scope drift:** none. `plan.md` and `research.md` now count 22 sections with `ui` (ADR-0023), in #401.
<!-- speckit:execution:end -->
















