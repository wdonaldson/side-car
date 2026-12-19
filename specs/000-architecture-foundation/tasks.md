---
description: "Tasks for F00 Architecture foundation"
---

# Tasks: F00 Architecture foundation

**Input**: [spec.md](spec.md), [plan.md](plan.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md), [owner-decisions.md](owner-decisions.md)

**Epic**: [#101](https://github.com/wdonaldson/side-car/issues/101). Every task ends with its GitHub issue `(#N)`; tasks that ship in one PR share an issue. A task is done when the PR that says `Closes #N` merges ([constitution III](../../.specify/memory/constitution.md)).

**Tests**: required. Logic is written test-first by section, and every AC has a tagged proof `@AC-F00-x.y`: Playwright against the mocks by default, or `unit`, `integration` or `check` when `ac-proof.json` declares it (constitution X, 1.5.0).

**Prerequisite outside this feature**: the scaffold [#18](https://github.com/wdonaldson/side-car/issues/18) (`npm run ci`, workspace layout), the CI workflow #19 and the repo checks #20. Phase 2 onward needs #18.

## Format: `[ID] [P?] [Story] Description (#issue)`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: the user story in spec.md (US1–US6, US8, US9; there is no US7)

---

## Phase 1: Decisions (done in PR #140)

**Purpose**: the decisions every later task builds on. Shipped with the plan in PR #140.

- [X] T001 Accept ADR-0001 (Node 22, TypeScript, PM2, Storybook) in docs/adr/0001-tech-stack.md (#17)

- [X] T002 Accept ADRs 0007–0022, mark ADR-0003 and ADR-0006 amended, update docs/adr/README.md (#141)

- [X] T003 Amend constitution VII (criteria as data; fact providers and operators) and X (tagged proof per AC) to 1.5.0 in .specify/memory/constitution.md and AGENTS.md (#141)

- [X] T004 Pull team p75 (#76), the write-path core (#54), the content check (#153) and the directory (#154, #155) into M1 in ROADMAP.md (#142)

- [X] T005 Give identity, teams and the Activity log home epics (F01 US6, F02 US6, F13 US4) and record it in specs/000-architecture-foundation/owner-decisions.md (#143)

- [X] T006 Write ADR-0021 (no telemetry) in docs/adr/0021-no-telemetry.md (#150)

- [X] T007 Write the dependency and licence policy in docs/practices/dependencies-and-licences.md (#151)

- [X] T008 Write ADR-0011 (change-event pipeline) with the event schema in specs/000-architecture-foundation/contracts/change-events.ts and its consumers (#105)

- [X] T009 Write ADR-0018 (test layers, recordings without secrets, screenshot evidence) and ADR-0022 (mocks, mock engine, Storybook) in docs/adr/ (#110)

**Checkpoint**: when PR #140 merges, #17, #105, #110, #141, #142, #143 and #150 close, and `blocked` comes off #18, #103, #104, #106 and #111 (AC-F00-3.2).

---

## Phase 2: Foundational (blocks every user story)

**Purpose**: contracts, the section manifest, the logger and the build harness. Needs the scaffold #18.

- [X] T010 Move specs/000-architecture-foundation/contracts/*.ts into packages/contracts/src/ with a `VERSION` constant per contract and a barrel packages/contracts/src/index.ts (#103)

- [X] T011 Write sections.json at the repo root with the 21 sections of plan.md (id, tier, paths, dependsOn, epics, namespace, suites) (#157)

- [X] T012 [P] Test first, then scripts/check-sections.ts: sections.json matches the sections table in docs/architecture.md; test in scripts/test/check-sections.test.ts (#157)

- [X] T013 [P] Test first, then the `Secret` type and redaction paths in packages/core/src/secret.ts; test in packages/core/test/secret.test.ts (#158)

- [X] T014 Test first, then the logger factory in packages/core/src/logger.ts: pino, `prdash:<section>:<component>`, correlation id through AsyncLocalStorage, redaction with a canary secret; test in packages/core/test/logger.test.ts (#158)

- [X] T015 [P] Mock GitHub server (REST and GraphQL, GitHub.com and Enterprise Server shapes, scenarios, fixed clock, fault injection, git over HTTP and SSH) in mocks/github/ (#144)

- [X] T016 [P] Mock Azure DevOps server (Services and Server API versions, PAT auth, iterations, policies, votes) in mocks/ado/ (#144)

- [X] T017 Build mock repos and PR scenarios with scripts/build-mock-repos.ts into mocks/scenarios/ (#144). The sample repo has no branches yet, so the history is built deterministically from each scenario; importing its branches is a follow-up

- [X] T018 `npm run dev:mock` starts both mock servers, the mock engine and the app in package.json and server/src/bin/dev.ts (#144)

- [X] T019 Mock review engine (scripted findings, usage, timeouts, refusals, usage-limit events) in mocks/engine/ (#146)

**Checkpoint**: contracts compile, sections are declared, logging is safe, and the app runs against the mocks.

---

## Phase 3: User Story 1 - Architecture overview (Priority: P1)

**Goal**: one document tells a contributor where any change belongs.

**Independent test**: read docs/architecture.md and place three sample issues from different epics in their sections without help.

- [x] T020 [US1] Add C4 context, container and component diagrams (Mermaid) to docs/architecture.md (#102)

- [x] T021 [US1] Replace "Behaviour with no epic yet" with the decided homes (`directory` in F01 and F02, `activity` in F13, diagnostics in F13) in docs/architecture.md (#102)

- [x] T022 [US1] Test first, then scripts/ac-owners.ts: maps every AC of F01–F18 (from the epics) to its owning section and writes docs/architecture/ac-owners.md; fails on an AC with no owner (#102)

- [x] T023 [US1] Declare AC-F00-1.1 and AC-F00-1.2 as `check` proofs in ac-proof.json and run scripts/ac-owners.ts in `check:docs` (#102)

- [x] T024 [P] [US1] Update paths in AGENTS.md and skills/*/SKILL.md (`server/agent` becomes `sections/agent-runner`, `server/git` becomes `sections/workspace`; affected e2e on every push in skills/prdash-tests/SKILL.md) (#102)

**Checkpoint**: US1 complete; every epic's behaviour has an owner.

---

## Phase 4: User Story 2 - Extension points (Priority: P1)

**Goal**: a new platform, engine, criterion or theme is one contract implementation plus one registration.

**Independent test**: register the fake connector, engine and criterion; the diff touches only their folders and server/src/registrations.ts.

### Contract kits first

- [X] T025 [P] [US2] Contract test kit for `SourceConnector` (reads, capabilities, write port behind `ActionContext`) in packages/contracts/src/source-connector.kit.ts (#103)

- [X] T026 [P] [US2] Contract test kit for `ReviewEngine` (probe, estimate, run, usage, cancel) in packages/contracts/src/review-engine.kit.ts (#103)

- [X] T027 [P] [US2] Contract test kits for ranking signal, Focus reason, notification channel, settings key and theme pack in packages/contracts/src/*.kit.ts; each returns an explanation (#104)

- [X] T028 [P] [US2] Contract test kits for fact provider and criteria operator, and schema tests for the `urgency` and `auto-review` data kinds, in packages/contracts/src/criteria.kit.ts (#104)

### Implementation

- [X] T029 [US2] Test first, then `Registry<T>` in packages/core/src/registry.ts and the single wiring file server/src/registrations.ts (#103)

- [X] T030 [US2] Fake platform connector in server/test/fakes/fake-connector/ registered from a test registration, held to the contract kit, with no code outside it and its registration changed; the queue and Focus proof is T073 (#226)

- [x] T031 [US2] API Extractor reports in packages/contracts/api/ and scripts/check-contracts.ts that fails on an incompatible change without a `VERSION` bump; `check` proof `@AC-F00-2.4` (#103)

- [X] T032 [US2] Fake engine in server/test/fakes/fake-engine/ and a sample urgency criterion in fixtures/packs/sample.json; proof `integration` server/test/fake-engine.test.ts `@AC-F00-2.3` (there is no screen that runs a review to drive with Playwright: the proof runs the registered engine through the worker's review path) (#104)

- [X] T033 [US2] Built-in pack packs/builtin.json (views, urgency criteria, auto-review rules, risk tiers, agent detectors) and the pack schema and validator in server/src/sections/criteria, with no evaluation engine (F17 extends it); `unit` proof `@AC-F00-2.5` (#104)

- [ ] T034 [US2] Edition capabilities in the connector contract (GitHub Enterprise Server, Azure DevOps Server API versions, HTTPS proxy, custom CA bundle) with kit cases run against both mocks (#145)

- [X] T035 [US2] Contract kits recorded as `AC-F00-2.1` proofs in ac-proof.json, one per extension point (#104)

**Checkpoint**: US2 complete; fakes register with no other code changed.

---

## Phase 5: User Story 3 - Decisions as ADRs (Priority: P1)

**Goal**: every significant decision is an accepted ADR with options and consequences.

**Independent test**: list the ADRs; each is Accepted with alternatives and consequences.

- [X] T036 [US3] Add an entity diagram (Mermaid `erDiagram`) to specs/000-architecture-foundation/data-model.md and check schema v1 against every epic, recording gaps in the same file (#107)

- [X] T037 [US3] State the failed-migration restore steps (backup, verify, restore, report) in docs/adr/0010-storage-ports-ids-and-migrations.md (#107)

- [X] T038 [US3] `check` proof for AC-F00-3.1 in scripts/check-adrs.ts: every ADR listed in docs/adr/README.md is Accepted, Superseded or Proposed with a linked decision, and has Alternatives and Consequences sections (#107)

---

## Phase 6: User Story 4 - Security architecture (Priority: P1)

**Goal**: each threat has a structural control and a proving test.

**Independent test**: walk the threat model; every row names a control and a test that exists.

- [x] T039 [US4] STRIDE threat model for the loopback server, credentials, worktrees and agent runs, PR content and the UI in docs/security/threat-model.md; each row names its control and test id (#108)

- [x] T040 [US4] Table of structural controls for principles IV and V (a type, a boundary or a single code path) in docs/security/threat-model.md (#108)

- [x] T041 [US4] Test first, then scripts/check-threats.ts: every test id in the threat model exists; `check` proofs `@AC-F00-4.1` and `@AC-F00-4.2` (#108)

- [x] T042 [P] [US4] Write-path tests: a write without an `ActionContext` is rejected and no agent run or criterion can reach `ConnectorWrites`, in server/src/sections/actions/test/write-path.test.ts (#106)

- [x] T043 [P] [US4] Loopback tests: binds only to 127.0.0.1 and ::1, rejects a bad Host, Origin or launch token, in server/src/sections/service/test/loopback.test.ts (#108)

---

## Phase 7: User Story 5 - Fitness functions (Priority: P2)

**Goal**: CI fails, with a clear message, on a broken boundary, a raw setting read, a logged secret or a literal style.

**Independent test**: open the sample violating fixtures; each check fails and names the fix.

- [x] T044 [P] [US5] scripts/gen-depcruise.ts generates .dependency-cruiser.cjs from sections.json; a violating fixture fails naming the import; proof `@AC-F00-5.1` (#112)

- [x] T045 [P] [US5] ESLint rule in tools/eslint-rules/no-raw-setting.ts: setting reads outside `settings` fail; fixture test; proof `@AC-F00-5.2` (#112)

- [x] T046 [P] [US5] scripts/check-secrets.ts scans logs, the database and exports for token-shaped values; fixture test; proof `@AC-F00-5.2` (#112)

- [x] T047 [P] [US5] stylelint and ESLint rules: literal colour, font, radius and fixed layout widths outside web/src/theme/tokens fail and name the token; proof `@AC-F00-5.3` (#112)

- [x] T048 [US5] CI runs the contract kit for every registered implementation, from server/src/registrations.ts (#112)

---

## Phase 8: User Story 6 - Upgrades, budgets and standalone install (Priority: P1)

**Goal**: the tool installs and runs only on the developer's machine, survives upgrades, and its budgets are checked.

**Independent test**: fresh install and upgrade on fixture data; each budget has a named check.

- [x] T049 [US6] `prdash` upgrade path (drain, back up, migrate, resume) and the running version in Settings; proof e2e/storage/upgrade.spec.ts `@AC-F00-6.1` (#111)

- [X] T050 [P] [US6] Budget checks `perf:queue-render`, `perf:diff-open`, `bench:criteria`, `bench:api`, `perf:cold-start`, `perf:memory` in scripts/perf/ with the targets in plan.md; proof `@AC-F00-6.2` (#109). Registry docs/architecture/budgets.json, held by `check:budgets` in ci; the timing checks are in e2e/perf/ (`npm run perf`, not ci). Live now: cold start, memory, sync rate, gate; `perf:queue-render` waits for the `?cards=500` harness sample; the diff, criteria and API checks are named and wait for their sections

- [X] T051 [P] [US6] Accessibility baseline (keyboard, contrast, labels) with axe in each UI section's Playwright suite, in e2e/support/a11y.ts, used by the e2e/shell and e2e/storage suites and proved by e2e/shell/a11y-helper.spec.ts (#227)

- [X] T052 [US6] Standalone proof: no hosted or shared component, and network destinations limited to the configured platforms, engines and proxies, in e2e/service/standalone.spec.ts `@AC-F00-6.3` (#228)

---

## Phase 9: User Story 8 - Sections, tests and logs (Priority: P1)

**Goal**: each contributor knows their section's scope, suite and namespace, and the gate runs only what they touched.

**Independent test**: change one section; only its tests run; the traceability report lists its ACs; logs carry its namespace.

- [X] T053 [US8] Complete the sections table in docs/architecture.md (owned data, epics, test-first scope, suite, namespace); `check` proof `@AC-F00-8.1` through scripts/check-sections.ts (#157)

- [X] T054 [US8] Generate Vitest projects and Playwright projects (phone 390, tablet 768, desktop 1440) from sections.json in vitest.workspace.ts and playwright.config.ts (#157)

- [X] T055 [US8] Test first, then scripts/affected.ts: `npm run ci` and `e2e:affected` run only the touched sections plus contracts and core, and print a timing summary against 90 s and 3 min; proof `@AC-F00-8.2` (#157)

- [X] T056 [US8] Test first, then scripts/check-ac.ts and ac-proof.json: a report of every AC of every pulled feature with its proofs and status, flagging ACs with none; proof `@AC-F00-8.3` (#157)

- [X] T057 [US8] Every section gets its logger from packages/core; `unit` proof `@AC-F00-8.4` that entries carry namespace and correlation id and redact secrets (#229)

- [x] T058 [US8] Activity log core: `activity_entry`, the write port and entries for syncs, runs and posts; proof `@AC-F00-8.5` (#156)

- [x] T059 [US8] Layout primitives `AppFrame`, `SplitView`, `Sheet` and `CardList` with Storybook stories for each state, in web/src/shell/; proof `@AC-F00-8.6` at three viewports (#148)

---

## Phase 10: User Story 9 - Background running and agent cost (Priority: P1)

**Goal**: the service and worker keep running, recover from crashes, and every run's cost is estimated, capped and recorded.

**Independent test**: kill the worker mid-run; PM2 restarts it; the job completes once; Activity shows the run and its cost.

- [X] T060 [US9] ecosystem.config.cjs (prdash-service, prdash-worker, restart, pino-roll) and the launcher `start`, `stop`, `logs` in server/src/bin/prdash.ts; proof `@AC-F00-9.1` (#159)

- [X] T061 [US9] Test first, then the job queue in server/src/sections/storage/ (dedupe key, `not_before`, lease, attempts, payload version) (#159)

- [X] T062 [US9] Kill-the-worker proof: a run in progress, the worker killed, PM2 restarts it, the job completes once and is charged once, in server/src/sections/service/test/recovery.test.ts, an integration proof declared in ac-proof.json (real PM2, mock engine, no screen) `@AC-F00-9.2` (#159)

- [X] T063 [US9] Test first, then the cost ledger in server/src/sections/agent-runner/domain/cost.ts: P50/P90 estimate, P90 reservation, settle in micro-USD, caps combine by minimum, subscription run cap; proof `@AC-F00-9.3` (#160)

- [X] T064 [US9] Background lifecycle: pause file and `prdash pause`, single-instance lock and heartbeat, coalesced ticks after sleep, waiting on a locked credential, start-up cleanup of leases, processes and worktrees; proof `@AC-F00-9.4` (#159)

---

## Phase 11: Polish and cross-cutting

- [x] T065 [P] Time model: detect the time zone, set it at Global, override per source, project or repo; business hours for wait facts (#152)

- [X] T066 [P] Baseline generator per section 4 of docs/research/review-benchmarks.md: `npm run baseline`, the metrics section (`server/src/sections/metrics`, a facts port, a mock-scenario source), business hours from the time settings keys (#147). Team health showing it beside the bands is F14's.

- [x] T067 [P] `check:licences`, a CycloneDX SBOM per release and .github/dependabot.yml (#151)

- [X] T068 [P] AI review evaluation harness over the mock engine and the seeded scenarios in mocks/eval/ (`npm run eval:agent`, labelled cases in mocks/eval/cases, regression gate `--check` in `npm run ci`) (#146)

- [X] T069 Run quickstart.md against the scaffold and record the result in specs/000-architecture-foundation/quickstart.md (#149)

- [X] T070 Close the spec-kit loop trial: tasks synced, PRs close their issues, `/speckit-converge` result recorded in docs/development-model.md (#149). Round 1 is recorded; the final Converged result is added there when converge reports it.

---

## Dependencies and execution order

- **Phase 1** is done (PR #140).
- **Phase 2** needs the scaffold #18; it blocks every story.
- **US1** and **US3** need only Phase 1 and can start now (docs and checks).
- **US2**, **US8** need Phase 2. **US4** needs US2 (write path) for T042. **US5** needs US8's sections.json (T011). **US6** needs US8 and the job queue (T061). **US9** needs US2 (engine contract) and Phase 2 mocks.
- Within a story: tests or kits first, then implementation, then the tagged proof.

### Parallel opportunities

- Phase 2: T013 with T015 and T016 (core, mock GitHub, mock ADO).
- US2: T025–T028 (four kit files).
- US5: T044–T047 (four independent checks).
- Phase 11: T065–T068.

## Implementation strategy

1. **Now**: merge PR #140; do US1 (T020–T024) and US3 (T036–T038), which need no code.
2. **With #18**: Phase 2, then US8 and US2 together. This is the MVP: sections, logger, contracts, mocks and the affected gate, enough to start M1 safely.
3. **Then**: US9, US4, US5, US6, and Phase 11.
4. Each PR closes one issue; run `/speckit-github-sync` after each.

## Phase 12: Convergence

**Purpose**: work `/speckit-converge` found still unbuilt, partial or contradicting after the first implementation pass. Gaps already carried by an open task above (T015, T027, T028, T032, T033, T034, T035, T051, T052, T057, T069, T070) are not repeated here.

- [X] T071 [US3] Declare AC-F00-3.2 as a `check` proof in specs/000-architecture-foundation/ac-proof.json: `check:adrs` (ADR-0001 Accepted) and the scaffold's `npm run ci`, so `check:ac` stops listing it as unproven per AC-F00-3.2 (partial) (#224)

- [X] T072 [US8] Add an ESLint rule in tools/eslint-rules/ that fails `console.*` in server, web and package code outside tests and the `prdash` launcher output, with a fixture test, so "when any section logs, entries are structured" holds by enforcement and not by convention per AC-F00-8.4 and Constitution XI (partial) (#225)

- [ ] T073 [US2] AC-F00-2.2 queue and Focus proof: `e2e/ranking/fake-platform.spec.ts` `@AC-F00-2.2` shows the fake platform's PRs in Full queue and Focus; blocked by the F02 Full queue screen (#40) and the F03 Focus screen (#42) (#264)

- [X] T074 [US6] UnitOfWork implementation, every section's repositories registered (#271)

## Phase 13: Convergence

**Purpose**: work the second `/speckit-converge` run (after the first quickstart run, T069) found still unbuilt, partial or contradicting. The open tasks T034 and T073 carry the rest and are not repeated here.

- [X] T075 [US8] `npm run report:ac`: after a test run, write `reports/ac-traceability.json` and `.md` listing every AC of every pulled feature with its proofs and a status (`proven`, `failing`, `flaky`, `skipped`, `unproven`, `orphan`) read from the Vitest and Playwright JSON results, with a fixture test; `check:ac` stays the static half, per AC-F00-8.3 (partial) (#331)

- [X] T076 [US8] `npm run evidence` builds the PR's Evidence block from the shot manifest that `shot()` writes under `PRDASH_EVIDENCE`, grouped by AC, and `npm run shots:spec` re-takes `docs/visuals/`, with a fixture test, and moves the screenshot helpers of `e2e/shell`, `e2e/storage` and `e2e/sync` onto the shared `shot()` in `e2e/support/shots.ts`, per ADR-0018 and Constitution X (missing) (#332)

- [X] T077 [US9] Make `prdash` runnable by name from a clone and an install (a `bin` entry that runs `server/src/bin/prdash.ts`), and check that `npx prdash status` works in the launcher's tests, per ADR-0020 (partial) (#333)

- [X] T078 [US9] Make `server/src/bin/dev.ts` run the service and the worker in one process on a database, as plan.md's project structure says, or amend that line in plan.md and the quickstart through the owner if the fixture-only dev server is intended, per plan: project structure (partial) (#334)

## Phase 14: Convergence

**Purpose**: work the third `/speckit-converge` run (on `main` after T075, T077 and T078 merged; T076 merged soon after) found still unbuilt or partial. The open tasks T034 and T073 carry the rest and are not repeated here.

- [X] T079 [US9] Foreground mode: `npm start` and `prdash run` with no PR start the service and the worker in one foreground process on the real data dir with no PM2, stop both on Ctrl-C, refuse a second instance, and say background auto-review needs PM2 or this process, with a launcher test; fix `docs/architecture.md` line 68 to name the real command, per spec: edge case "PM2 not installed" and plan.md Constraints (missing) (#350)

- [X] T080 [US8] `npm run test:section -- <section>` runs that section's Vitest project and lists the sections when the name is unknown, with a test of the lookup against `sections.json`, per plan: project structure and AC-F00-8.1 (partial) (#351)

- [X] T081 [US8] Move the UI primitives (Button, Icon, Tag, Toggle, Tooltip, Popover, Menu, Sheet, ConfirmDialog, SyncNotice, OpenInPlatform, states, CardList, SplitView, the layout hooks and ui.css, with their stories, tests and e2e proofs) from web/src/shell to a web section `ui` with no behaviour change, so sections can use them. Add the section to sections.json and the architecture table, regenerate depcruise, and write ADR-0023. Relax check-sections so numbered-tier sections may depend on `ui`, and add a depcruise rule that server/ never imports web/. Proof: check:sections, check:deps, and the Storybook and e2e suites unchanged, per the PO decision of 2026-12-17 (option 1) (partial) (#360)

- [X] T100 [US8] Pull request CI runs only what the PR touches: `scripts/affected.ts` gains `--run stories` (the stories of the affected sections, all when shared web code changes), `AFFECTED_ALL` (a full run) and `AFFECTED_ENFORCE` (the 90 s unit and 3 minute story and e2e budgets fail a narrow run); `ci.yml`'s gate and browser jobs use them, and a push to main or a `train/*` pull request runs every project, story and heavy job (visual snapshots, perf budgets, all tests); job names unchanged (D32, #828)

## Phase 15: Hotspot files

**Purpose**: the product owner's decision of 2026-12-18: the files every PR edits (the task lists, the service's wiring list, the shared API module, the architecture page, `package.json` scripts, the fact-provider list, the built-in pack, the sample pack) cause most merge conflicts between agents working in parallel. Each becomes one file per contribution, discovered or generated and checked, so a PR edits only its own. Behaviour-neutral, no contract or API change (D8); the pattern is [ADR-0025](../../docs/adr/0025-hotspot-files-one-file-per-contribution.md).

- [x] T082 [US8] `npm run check:tasks-layout` (`scripts/check-tasks-layout.ts`, in `ci`): task lines in every `specs/*/tasks.md` never touch, with a test that merges two branches editing neighbouring tasks (#784)

- [x] T083 [US8] Each section contributes its own handlers from its own file; `server/src/service-handlers.ts` and the worker's and the bins' wiring lists are discovered, not hand-edited (#785)

- [x] T084 [US8] Split `packages/shared/src/api.ts` into per-section modules under `packages/shared/src/api/`, re-exported from `api.ts`, no API change (#786)

- [x] T085 [US8] Generate the per-section part of `docs/architecture.md` from `sections.json` and each section's own doc file, with a check that it is current (#787)

- [x] T086 [US8] One runner discovers the per-feature `check:` scripts so `package.json` is not edited to add one (#788)

- [x] T087 [US8] Each fact provider registers itself from its own file; `server/src/fact-providers.ts` and `server/src/sections/facts/index.ts` list nothing by hand (#789)

- [x] T088 [US8] Split `packs/builtin.json` into one file per criterion under `packs/builtin/`, assembled at build time with the published pack format unchanged; the criteria, facts and focus tests and benches read it through `readBuiltinPack` (server/src/sections/criteria, server/src/sections/facts, server/src/sections/focus) (#790)

- [x] T089 [US8] Generate `packs/sample-pack.json` at build and in CI instead of committing it, or record in ADR-0025 why it must be committed (#791)

- [x] T090 [US8] Each section's storage adapters and migrations register from their own files (`storage/migrations/<version>-<section>.ts`, `storage/exports/*.ts`), listed by a generated index (#795)

- [ ] T091 [US8] The worker's wiring is one file per section (`server/src/worker-compose/`), like the service's (#796)

- [ ] T092 [US8] Built-in extensions register from their own files (`server/src/registration/`); `registrations.ts` lists none by hand (#797)

- [x] T093 [US8] `server/src/sections/service/process.ts` is split so a PR edits only its own part (#798)

- [x] T094 [US8] `server/src/bin/dev.ts` composes from per-area parts (`server/src/bin/dev-parts/`) listed by a generated index (#799)

- [x] T095 [US8] Each web section contributes its screens, Settings panels, bar status and notice from its own file (`web/src/compose/`); `main.tsx` and `web/src/shell/Shell.tsx` list none by hand; the shell moves its theme, search, sample-link and key handling to hooks (web/src/shell, e2e/shell) (#800)

- [x] T096 [US8] The mock servers register one route module per API area (`mocks/<platform>/src/routes/`) (#802)

- [x] T097 [US8] A size guard: ESLint max-lines (warn 400, error 600, exceptions name a task) and `npm run report:hotspots` for the most-touched files (#803)

- [x] T098 [US8] Split the GitHub pull-request adapter (631 lines, server/src/sections/connectors/adapters/github/pull-request.ts) by concern into queries, requirements and merge state, mapping and the read, then remove its size-guard exception (#840)

- [ ] T099 [US8] PRs stop ticking their own task: `npm run tasks:sync` (`scripts/tasks-sync.ts`) ticks a task whose issue a merged PR that names it closed; idempotent; `--commit --issue N` opens a "chore: tick tasks" PR, never pushes main (#899)

- [ ] T104 [US8] Generators and checks are files under `scripts/generators/` and `scripts/checks/`, found by `npm run gen` and `npm run checks`; the existing `check:*` scripts keep working and move over gradually ; the header of the generated index in `server/src/sections/facts` names the new command (#900)

- [ ] T101 [US8] `CONTRIBUTING.md` is assembled from one file per topic under `docs/contributing/`, with a check that it is current (#901)

- [ ] T102 [US8] `sections.json` is assembled from `sections/<id>.json`; `.dependency-cruiser.cjs` is generated and not committed (#903)

- [ ] T103 [US8] `Shell.tsx` provider and notice extensions are one file each under `web/src/shell/app/ext/`, listed by a generated index (#904)

- [ ] T105 [US9] The foreground test waits for the whole two-line banner before it asserts (`server/src/sections/service/test/foreground.test.ts` raced the second line under load), per spec: edge case "PM2 not installed" (#943)
