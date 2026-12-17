# Feature Specification: F00 Architecture foundation

**Feature Branch**: `f00-architecture`

**Created**: 2026-12-16

**Status**: In progress

**Input**: Epic #101, pulled with `/speckit-github-pull 101`

## Source *(mandatory)*

- **Epic**: [#101](https://github.com/wdonaldson/side-car/issues/101), pulled 2026-12-16T16:00:15Z (snapshot in `github/`)
- **Milestone(s)**: M0 Foundations, before any feature work
- **Walkthrough**: not applicable (no screens); diagrams go in `docs/architecture.md`

## Constitution check *(mandatory)*

- **I. An approval means a person read the change**: the API's write path and the review module make the approve gate structural (only one code path can post a vote, and it checks viewed files and head SHA).
- **II. AI is advisory**: risk, fast-path and approve eligibility live in a section that takes no AI input; a fitness check proves it.
- **III. GitHub holds the scope**: this spec's ACs are the epic's; tasks become sub-issues of #101.
- **IV. Nothing posts without a click**: writes carry a user action id; connectors reject writes without one (#106).
- **V. Safe by construction**: threat model (#108); secrets only by reference; worktree sandbox; loopback server.
- **VI. Both platforms**: connector contract and suite (#103).
- **VII. Built to grow**: nine extension points, versioned; hosted seam named, nothing built for it.
- **VIII. Calm by default**: no effect on architecture beyond notification channels being opt-in.
- **IX. Evidence**: ACs map to tests; fitness checks in CI.
- **X. Proven by section** and **XI. Transparent by default**: sections, per-section Vitest and Playwright suites, namespaced logging, Activity log (US8).
- **Constraints**: phase 1 standalone, Node and PM2.

## Visuals *(mandatory for anything a user sees)*

Not applicable: F00 produces documents, contracts and checks. The Activity log (AC-F00-8.5) gets visuals when its feature slice is specified.
- **AC-F00-8.6** **Given** the web shell, **when** the M1 scaffold lands, **then** fluid layout primitives (app frame, split view, sheet, card list) and fluid type and spacing tokens exist, every UI section's Playwright suite runs at phone (390), tablet (768) and desktop (1440) viewports, and a CI check fails on fixed-width layout containers outside the primitives.



## User Scenarios & Testing *(mandatory)*

### User Story 1 - Architecture overview (Priority: P1)

As a contributor, I can read one architecture document and know the modules, sections, boundaries, dependency direction and where my change belongs.

**Why this priority**: Everything in M1 builds on it.

**Independent Test**: Read docs/architecture.md and place three sample issues from different epics in their sections without help.

**Acceptance Scenarios** (IDs from the epic; never renumber):

- **AC-F00-1.1** **Given** a contributor new to the repo, **when** they open `docs/architecture.md`, **then** it shows context, container and component diagrams, lists every module with its responsibility and allowed dependencies, and links each decision to its ADR.
- **AC-F00-1.2** **Given** any feature epic (F01 onward, including any added later), **when** it is traced to the component view, **then** every behaviour in it has an owning module (no orphan behaviour), recorded in a table in the overview.

---

### User Story 2 - Extension points (Priority: P1)

As a contributor adding a platform, engine, rule, signal, criterion, reason, channel or theme, I implement one versioned contract and register it; nothing else changes.

**Why this priority**: Everything in M1 builds on it.

**Independent Test**: Register the fake connector, engine and criterion; the diff touches only their folders and registrations.

**Acceptance Scenarios** (IDs from the epic; never renumber):

- **AC-F00-2.1** **Given** the nine extension points above, **when** the contracts are published, **then** each has a versioned interface, a registry, a reference implementation and a contract test suite in the repo.
- **AC-F00-2.2** **Given** a sample "fake platform" connector in the test tree, **when** it is registered, **then** its PRs appear in the queue and Focus with no code changed outside the connector and its registration.
- **AC-F00-2.3** **Given** a sample review engine and a sample urgency criterion, **when** each is registered, **then** it runs through the same path as the built-in ones and its contract suite passes.
- **AC-F00-2.4** **Given** a contract changes incompatibly, **when** its version is not bumped, **then** CI fails. Until v0.1 is released this applies to data schemas only; an internal code contract needs an updated baseline but no version bump (owner, 2026-12-17).
- **AC-F00-2.5** **Given** views, urgency criteria, auto-review triggers and bulk pre-filters, **when** designed, **then** they are data evaluated by one criteria engine over a documented fact catalogue (F17); adding a fact is the code extension point, and safety floors stay in code.

---

### User Story 3 - Decisions as ADRs (Priority: P1)

As the owner, every significant decision (stack, storage, API, events, packaging, runner) is an accepted ADR with options considered.

**Why this priority**: Everything in M1 builds on it.

**Independent Test**: List the ADRs; each is Accepted with alternatives and consequences.

**Acceptance Scenarios** (IDs from the epic; never renumber):

- **AC-F00-3.1** **Given** the decisions on stack, storage, API, event pipeline, packaging and extension loading, **when** the feature is done, **then** each is an ADR with status Accepted, the options considered and the consequences.
- **AC-F00-3.2** **Given** #17 (tech stack), **when** it closes, **then** ADR-0001 is Accepted and the scaffold (#18) is unblocked.

---

### User Story 4 - Security architecture (Priority: P1)

As a security reviewer, I can read the threat model and see each threat's structural control and proving test.

**Why this priority**: Everything in M1 builds on it.

**Independent Test**: Walk the threat model; every row names a control and a test.

**Acceptance Scenarios** (IDs from the epic; never renumber):

- **AC-F00-4.1** **Given** the threat model, **when** a reviewer reads it, **then** every STRIDE category is covered for the loopback server, credentials, worktrees and agent runs, PR content and the UI, and each threat names its control and the test that proves it.
- **AC-F00-4.2** **Given** the controls for principles IV and V, **when** the design is reviewed, **then** each is enforced structurally (a type, a boundary or a single code path), not only by convention.

---

### User Story 5 - Fitness functions (Priority: P2)

As a contributor, CI fails if I break a boundary, read a raw setting, log a secret or hard-code a style value.

**Why this priority**: Keeps the architecture from eroding once many agents contribute.

**Independent Test**: Open sample violating PRs; each check fails with a clear message.

**Acceptance Scenarios** (IDs from the epic; never renumber):

- **AC-F00-5.1** **Given** a PR where the UI imports a connector directly, **when** CI runs, **then** the dependency-rule check fails and names the import.
- **AC-F00-5.2** **Given** a PR that reads a setting without the resolver, or writes a value shaped like a token to a log or the database, **when** CI runs, **then** it fails.
- **AC-F00-5.3** **Given** a PR that adds a literal colour, font or radius to UI code instead of a design token, **when** CI runs, **then** it fails and names the token to use.

---

### User Story 6 - Upgrades, budgets and standalone install (Priority: P1)

As a developer, I install and run the tool entirely on my own machine (nothing hosted), my data survives upgrades, and quality budgets are checked automatically.

**Why this priority**: Everything in M1 builds on it.

**Independent Test**: Fresh install and upgrade on fixture data; budgets have named checks.

**Acceptance Scenarios** (IDs from the epic; never renumber):

- **AC-F00-6.1** **Given** the packaging decision, **when** a user installs and later upgrades, **then** the documented path keeps settings, drafts and history, takes a backup before migrations, and shows the running version in Settings.
- **AC-F00-6.3** **Given** the packaging decision, **when** a developer installs the tool, **then** it runs entirely on their machine with their own credentials, and no feature requires a hosted or shared component.
- **AC-F00-6.2** **Given** the quality attributes, **when** they are published, **then** each budget (for example 500 PRs re-render under 100 ms; a 2,000-file diff opens under 2 s) has a named automated check.

---

### User Story 8 - Sections, tests and logs (Priority: P1)

As a contributor, I know my section's ownership, test-first scope, Playwright suite and log namespace, and the gate runs only what my change touches.

**Why this priority**: Everything in M1 builds on it.

**Independent Test**: Change one section; only its tests run; the traceability report lists its ACs; logs carry its namespace.

**Acceptance Scenarios** (IDs from the epic; never renumber):

- **AC-F00-8.1** **Given** `docs/architecture.md`, **when** read, **then** it lists every section with its responsibility, owned data, epics served, allowed dependencies, test-first scope, Playwright suite and log namespace.
- **AC-F00-8.2** **Given** a PR that touches one section, **when** `npm run ci` runs, **then** only that section's unit and e2e tests (plus shared contracts) run, and the gate finishes within the budget set in the plan.
- **AC-F00-8.3** **Given** e2e tests tagged with AC IDs, **when** the traceability report runs, **then** it lists every AC of every pulled feature with its tests and status, and flags ACs with none.
- **AC-F00-8.4** **Given** the logger, **when** any section logs, **then** entries are structured, carry the section namespace and correlation id, and a test proves secrets are redacted.
- **AC-F00-8.5** **Given** the Activity log design, **when** a sync, an agent run or a post happens, **then** the user can see what happened, why, which click caused a post, and what a run cost.
- **AC-F00-8.6** **Given** the web shell, **when** the M1 scaffold lands, **then** fluid layout primitives (app frame, split view, sheet, card list) and fluid type and spacing tokens exist, every UI section's Playwright suite runs at phone (390), tablet (768) and desktop (1440) viewports, and a CI check fails on fixed-width layout containers outside the primitives.

---

### User Story 9 - Background running and agent cost (Priority: P1)

As a user running auto-reviews, the service and worker keep running under PM2, recover after a crash, and every run's cost is estimated, capped and recorded.

**Why this priority**: Everything in M1 builds on it.

**Independent Test**: Kill the worker mid-run; PM2 restarts it; the job completes once; the Activity log shows the run and its cost.

**Acceptance Scenarios** (IDs from the epic; never renumber):

- **AC-F00-9.1** **Given** the repo's PM2 config, **when** started, **then** it runs the service and the background worker, restarts either on a crash, and keeps rotated logs.
- **AC-F00-9.2** **Given** the worker is killed mid-run, **when** PM2 restarts it, **then** leased jobs are recovered or re-queued exactly once, and no run is double-billed.
- **AC-F00-9.3** **Given** the agent-cost design, **when** published, **then** every engine reports usage through one interface, estimates before running, records actuals after, and budgets are enforced before a run starts.
- **AC-F00-9.4** **Given** the background operations design, **when** the app's UI is closed, the machine sleeps and wakes, the credential store is locked, or the app is upgraded mid-run, **then** jobs wait or resume with a stated reason, missed work is coalesced (no stampede), only one instance runs jobs, orphaned processes and worktrees are cleaned on start, and the user can pause everything from the UI or the command line.
- **AC-F00-9.5** **Given** active hours (Global default US Eastern, Mon–Fri 06:00–20:00, overridable by source, org/project or repo), **when** the clock is outside the resolved window, **then** the worker makes no GitHub or Azure DevOps calls and starts no auto-review on its own, a run already started finishes, manual actions still work, and exactly one catch-up sync runs when the window opens.

---

### Edge cases

- Phase 1 is a standalone tool; a future hosted mode must fit through named seams without building anything for it now.
- Plugins loaded from outside the repo: not in v1 (built-in implementations only); the contracts allow it later.
- Offline start with an expired credential: the app opens from cache and says what is stale.
- PM2 not installed: the app still runs in the foreground (`npm start`); background auto-review needs PM2 and says so.
- Outside the active window the app is not broken: Settings says "paused until Mon 06:00 ET"; a manual refresh, a manual review and every post still work.
- A window that crosses midnight belongs to the day it opens on; on a daylight saving day it is an hour shorter or longer in real time; a start time that does not exist (the spring-forward gap) opens when the clock jumps over it.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The architecture MUST define sections, each owning code, data, tests, an e2e suite and a log namespace.
- **FR-002**: Dependencies MUST point inward (UI → API → domain → ports; adapters implement ports), checked in CI.
- **FR-003**: Each of the nine extension points MUST have a versioned interface, a registry, a reference implementation and a contract suite.
- **FR-004**: Sync MUST emit normalized, idempotent change events consumed by ranking, Focus, urgency, auto-review and metrics.
- **FR-005**: The only write path to GitHub or Azure DevOps MUST require a user action id.
- **FR-006**: Storage MUST sit behind repository interfaces, with numbered migrations and a backup first.
- **FR-007**: The service and the background worker MUST run under PM2 with restart, rotated logs and job recovery.
- **FR-008**: Every engine MUST estimate before a run, report usage after, and be refused when a budget would be exceeded.
- **FR-009**: Logging MUST be structured, namespaced and redacting; user-visible actions MUST also go to the Activity log.
- **FR-010**: The gate MUST run only the touched sections' tests per PR and the full suite on `main`.
- **FR-012**: Unattended work MUST survive a closed UI, sleep and wake, a locked credential store and upgrades, with one running instance, start-up cleanup, and a global pause.
- **FR-011**: Nothing in phase 1 MAY require a hosted or shared component.
- **FR-013**: Unattended calls to a platform and auto-review starts MUST run only inside the active window, the Global setting `time.activeHours` (default US Eastern, Mon-Fri 06:00-20:00, owner decision 2026-12-16). Outside it the worker makes no call of its own; a run already started finishes; anything the user does by hand works at any time; when the window opens after a gap exactly one catch-up sync runs. A source, org/project or repo MAY override it through the scope cascade. The time zone, business hours (default Mon-Fri 09:00-17:00) and holidays are settings keys on the same cascade; the zone and locale are detected on first run and stored at Global. Wait facts, SLA timers and digests count in the business hours of the PR's resolved scope (#152).

### Key Entities

Decided in the plan's `data-model.md`: pull request, iteration (head SHA), changed file, thread, comment, review, vote, check, run, finding, feedback, change event, job, budget ledger entry, activity entry, setting, override, credential reference, theme pack.

## Success Criteria *(mandatory)*

- **SC-F00-1** Adding the sample connector, engine and criterion touches only their own folders and registrations.
- **SC-F00-2** Every M1 issue names the section it changes; none needs an architecture decision that isn't an ADR.
- **SC-F00-3** No M1–M2 PR is blocked by an architecture question.
- **SC-F00-4** The per-PR gate for a one-section change runs in under 5 minutes on a 2020-era laptop.

## Platform notes

Not applicable at this level; the connector contract (#103) holds the GitHub and Azure DevOps differences.

## Backlog *(mandatory)*

| Issue | Slice | Milestone | ACs |
|---|---|---|---|
| #102 | Architecture overview: C4 views, module map and dependency rule | M0 | AC-F00-1.1, AC-F00-1.2 |
| #103 | Extension-point contracts: source connector and review engine | M0 | AC-F00-2.1, AC-F00-2.2, AC-F00-2.4 |
| #104 | Extension-point contracts: rules, ranking signals, urgency criteria, Focus reasons, channels, settings keys, themes | M0 | AC-F00-2.1, AC-F00-2.3 |
| #105 | ADR: change-event pipeline (normalized, idempotent, replayable) | M0 | AC-F00-3.1 |
| #106 | ADR: server–web API contract and the click-only write path | M0 | AC-F00-3.1, AC-F00-4.2 |
| #107 | ADR: domain model, schema v1 and migration strategy | M0 | AC-F00-3.1, AC-F00-6.1 |
| #108 | Threat model and security architecture | M0 | AC-F00-4.1, AC-F00-4.2 |
| #109 | Quality attributes: performance budgets, offline, accessibility, local observability | M0 | AC-F00-6.2 |
| #110 | Testing architecture: fixtures, recorded responses, contract suites, screenshot tests | M0 | AC-F00-2.1 |
| #111 | ADR: packaging, distribution, upgrades and versioning | M0 | AC-F00-3.1, AC-F00-6.1 |
| #112 | Architecture fitness checks in CI | M0 | AC-F00-5.1, AC-F00-5.2 |
| #17 | Decide the tech stack (ADR-0001) | M0 | AC-F00-3.1, AC-F00-3.2 |
| #141 | Decide: accept ADRs, amend constitution VII and X | M0 | AC-F00-3.1, 3.2 |
| #142 | Decide: fix the milestone inversions | M0 | AC-F00-1.2 |
| #143 | Decide: home epics for teams/identity and the Activity log | M0 | AC-F00-1.2, 8.5 |
| #144 | Sandbox orgs with seeded PRs and a fixture recorder | M0 | AC-F00-2.1, 8.3 |
| #145 | Decide: supported platform editions and corporate environments | M0 | AC-F00-2.1 |
| #146 | AI review evaluation set and harness | M0 | AC-F00-9.3 |
| #147 | Baseline today's review times | M0 | (F14 success measures) |
| #148 | UI component kit from the walkthrough | M1 | AC-F00-8.6 |
| #149 | Trial the spec-kit loop on F00 | M0 | (constitution III) |
| #150 | ADR: data, privacy and telemetry policy | M0 | AC-F00-4.1 |
| #151 | Dependency and licence policy | M0 | AC-F00-5.1 |
| #152 | Time zones, active hours, business hours and calendars | M0 | FR-013 (F14, F17 wait facts); its own ACs are on the issue |
| (new) | Sections, per-section tests, traceability, logging and Activity log | M0 | AC-F00-8.1–8.5 (created by `/speckit-github-sync` from tasks) |
| (new) | PM2 runner, job recovery and agent cost ledger | M0 | AC-F00-9.1–9.3 (created by `/speckit-github-sync` from tasks) |

## Out of scope

Building the features themselves; the scaffold (#18) and CI gate (#19, #20) implement these decisions.

## Assumptions

- Node 22 LTS and TypeScript (owner's direction); PM2 available on developer machines.
- Developers have git, and for agent reviews, the Claude Code CLI or another engine.
