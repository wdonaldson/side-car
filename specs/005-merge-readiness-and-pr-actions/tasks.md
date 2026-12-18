---
description: "Tasks for F05 Merge readiness and PR actions (M1)"
---

# Tasks: F05 Merge readiness and PR actions (M1: readiness and Open in source)

**Input**: [spec.md](spec.md), [plan.md](plan.md), [data-model.md](data-model.md)

**Epic**: [#6](https://github.com/wdonaldson/side-car/issues/6). **Scope**: the read-only v0.1 part, slices [#52](https://github.com/wdonaldson/side-car/issues/52) and [#53](https://github.com/wdonaldson/side-car/issues/53). The M2 actions (#54, #55, #83, #135) are listed under [Later](#later-m2-not-built-from-this-plan) and not scheduled. **Synced 2026-12-17** (the PO approved the plan): each task ends with the sub-issue it belongs to. The readiness and column tasks share the slice #52 and the Open-in-source tasks share #53, so a PR for one of them says `Refs #52` or `Refs #53`, and the last PR of a slice says `Closes`. T012 to T015 and T020 share the new sub-issue #689.

**Tests**: required. `readinessOf` is written test-first over the P3 case table; every AC delivered in M1 gets a tagged proof `@AC-F05-x.y` (Playwright against the mocks by default; `unit`, `integration` or `check` as declared in `ac-proof.json`, added by T012). Do not tag a test with an AC until the spec is merged.

**Prerequisites outside this feature**: [plan.md, Dependencies](plan.md#dependencies-on-other-sections) (DEP-1 to DEP-6). Built: the neutral model and both connectors' reads (F01), the Full queue, its kept per-PR answer and the details column (F02), the catalogue, the engine and the `facts` provider pattern (F17, F03), `OpenInPlatform`, the shortcut table and the layout primitives (F18). **Not built, written as dependencies**: the F17 queue bridge (#673), the accountable-human fact (F04), cached ownership rules (F03), the viewed-file state and approval policy (F06, M2).

**Analysis (`/speckit-analyze`, 2026-12-17, no CRITICAL findings)**: every AC and every FR maps to a task or is marked M2 (table below); no task lacks an AC, a slice or a "new slice" reason; the plan's constitution check has no violation; the spec, plan and data model agree on the three neutral-model additions, the `Readiness` shape and the fact ids. Two MEDIUM findings recorded, not blocking: the connector tasks T003 to T005 depend on the owner's D5 (the spike's outcome decides how GitHub's required checks are read), and `#52` and `#53` carry a `blocked` label for #40 that D6 asks the owner to lift.

## Format: `[ID] [P?] [Story] Description (ACs; slice)`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1 readiness, US2 action column presentation, US3 Open in source; foundation and polish tasks have none
- Constrained fields are cited as `data-model.md` followed by the entity and field.

---

## Phase 1: Setup

- [x] T001 [P] The readiness fixtures: `mocks/scenarios/readiness.json` and any mock support it needs, covering every row of the [P3 case table](plan.md#p3-the-rules-and-the-case-table): GitHub repositories with classic protection, rulesets only, protection hidden (`protectionHidden`) and no rules; required and optional checks in each state; approvals of different counts, one on an older commit with dismiss-stale on and off; a draft; a conflict; mergeability pending. Azure DevOps projects with minimum reviewers, a required reviewer with a path filter, blocking and non-blocking build policies, comment and work-item policies, and a fault that fails the evaluations read. Where the mocks cannot express a case (GitHub GraphQL `isRequired`, `mergeStateStatus`, dismiss-stale settings in the protection answer) the mock gains it first, with its own test. Each PR carries the merge state its platform would show, as the expected value the parity tests compare to (`mocks/scenarios/readiness.expected.json`, proved by `mocks/github/test/readiness-scenario.test.ts` and `mocks/ado/test/readiness-scenario.test.ts`; the case where an evaluations read fails is a `server-error` fault with a `pathPrefix`, set in the test). (AC-F05-1.1) (#52)

## Phase 2: Foundational (blocks the stories)

- [x] T002 [P] Contracts and the neutral model: `PullRequestDetail.mergeRules` and the four `PolicyRequirement` fields in [data-model.md](data-model.md), as optional additions in `packages/contracts/src/source-connector.ts` and the TypeBox schema in `server/src/sections/connectors/domain/model.ts` (closed objects stay closed); extend the connector contract suite's fixtures and the shared test kit; refresh the baseline with `contracts:update` (no version bump before v0.1). (AC-F05-1.1) (#52)
- [x] T003 [P] GitHub connector reads (after T002): `approvalsRequired` from the protection or ruleset (as a number on the `min-reviewers` policy), `codeOwnerReview`, `upToDateRequired` (strict required checks), `staleApprovalsDismissed`, `threadResolutionRequired`, and `mergeRules` with `state` `read`, `partial` (rulesets answered, protection hidden) or `unreadable`, and the cause, replacing the silent fallback in `optional()` for the rules reads only (other optional reads keep theirs). `server/src/sections/connectors/adapters/github/pull-request.ts` (`mergeRulesOf`): `read` also when GitHub's own merge state says clean although a source is hidden, and a 404 "not protected" with a blocked merge state is `partial` (see research.md and plan case 6b). Contract tests over the readiness scenario for each state (`github-merge-state.test.ts`). (AC-F05-1.1; gaps G1, G2, G6, G8) (#52)
- [x] T004 [P] Spike (after T001): whether GitHub's GraphQL gives, without admin rights, each check's "is required" flag for the PR (`isRequired` with the pull request id), the PR's `reviewDecision`, `mergeStateStatus`, and `autoMergeRequest`. Write the finding in `specs/005-merge-readiness-and-pr-actions/research.md` (what was tried against the mock and against the documented schema, what it costs per PR, what it cannot say). If confirmed, add the fields to the mock and read them in `readGraph` of `server/src/sections/connectors/adapters/github/pull-request.ts` (one query already runs per PR), set `checks[].required` from the flag; `mergeRules.state` (`read` when the flag answers although protection is hidden and `mergeStateStatus` shows nothing unreported blocks) is set by T003 from the merge state this task reads. D5 is adopted: the owner's read-only check on a public repository without admin rights confirmed the flag (see research.md); `partial` and `unreadable` still stand for what the flag cannot say. (AC-F05-1.1; gap G3, question D5) (#52)
- [x] T005 [P] Azure DevOps connector reads (after T002): `approvalsRequired`, `authorCounts` and `staleApprovalsDismissed` (reset votes on push) from the minimum-reviewers policy settings, `requiredReviewers` (identities and the path filter) from the required-reviewers policy, `threadResolutionRequired` from the presence of an enabled comment-requirements policy, and `mergeRules` `unreadable` with its cause when the evaluations read fails, instead of an empty list. In `server/src/sections/connectors/adapters/ado/pull-request.ts`; a read that fails with `no-access`, `not-found`, `unsupported` or `unreachable` is `unreadable` with the cause (the PR is still returned), while the rate limit, single sign-on and a bad credential still fail the read. A required reviewer the PR does not list is named by its id. Tests over the readiness scenario (`ado-merge-rules.test.ts`). (AC-F05-1.1; gaps G1, G2, G6, G7) (#52)
- [x] T006 [US1] `readinessOf(detail, context)` in `server/src/sections/facts/domain/readiness.ts`, pure, test-first: write `facts/test/readiness.test.ts` from the [P3 table](plan.md#p3-the-rules-and-the-case-table) (every row, both platforms, unknown never met, a known unmet beats an unknown, drafts, supersession of check runs, skipped and neutral met, review threads only on GitHub, the unknown causes), then the function, returning the `Readiness` of [data-model.md](data-model.md#readiness-new-value-in-facts-never-stored). No I/O, no clock, no logger in `domain`. Export it and the `Readiness` types from `facts/index.ts`. (AC-F05-1.1, FR-002 to FR-010; gaps G4, G5, G6) (#52)
- [ ] T007 [US1] The `facts.readiness` fact provider in `server/src/sections/facts/app/readiness-provider.ts`, after the file provider: reads `PrCache.get`, fills the ids in [data-model.md](data-model.md#facts-filled-catalogue-ids-no-new-fact-in-m1), gives `unknown` for a PR the cache does not hold; registered in `server/src/registrations.ts`; a test fails if two registered providers claim one fact id; `readiness.conflict`, `checks.required` and `readiness.ready` leave `BRIDGE_FACTS` in `ranking/adapters/queue-facts.ts` in the same change, with the F17 parity test keeping each built-in view's membership (waits for #673). Run `npm run gen:facts` and note the platform facts' interim provider in `docs/criteria-facts.md`'s source comment. (AC-F05-1.1, FR-009) (#52)
- [ ] T008 [US1] The queue reads the function: `createCacheQueuePort` computes `readinessOf` inside its kept per-PR answer and derives `checks`, `approvals`, `openThreads`, `conflict` and the new `readiness` from it; `packages/shared/src/api.ts` gains `QueueItem.readiness` (TypeBox, from the data model) and `checks: 'unknown'`; `ranking`'s views, scorer and fixtures handle `unknown` as the other unknown row fields do; delete `checksOf` and `approvalsOf`; update the F02 view-parity suite for repositories with no required checks (a PR with none required and nothing against it is now ready, plan P6). Test first: for every PR of the readiness scenario the row, the facts and the "Ready to merge" membership agree. (AC-F05-1.1, FR-009, FR-011, FR-019; gap G4) (#52)

## Phase 3: User Story 1 - Readiness checklist (P1, M1)

- [ ] T009 [P] [US1] `ReadinessChecklist` in `web/src/sections/facts/` (exported from its `index.ts`): renders `item.readiness` as a collapsed section whose summary is one word (ready, not ready, not known) with the first blocker, then the lines in order; required and optional checks as two groups; each unknown line shows its cause words; state by icon and word, not colour alone; check, policy and reviewer names as text, truncated; wraps at 390. Storybook stories for ready, not ready (each line), waiting, unknown (each cause), a draft, a platform requirement that gates and one that does not, long names; unit tests for the labels. (AC-F05-1.1, FR-001 to FR-006, FR-017, FR-018) (#52)
- [ ] T011 [US1] Mount it: `QueueDetail` drops `detailModel.readiness` and renders `ReadinessChecklist` and the `ActionColumn` slot in the prototype's order (header with Open in source, buttons, AI state and placeholder, Merge readiness, Ranking and provenance, both collapsed); `QueuePanel` takes the actions slot and `web/src/main.tsx` passes `ActionColumn`; remove the "review and actions arrive with the review screen" line; the phone layout keeps the column as its own page with Back. Update `QueueDetail` and `queue-model` tests. (AC-F05-1.1, FR-001, FR-018) (#52)

## Phase 4: User Story 2 - The action column's controls, disabled with their reason (P1, M1 presentation)

- [ ] T010 [P] [US2] `ActionColumn` in `web/src/sections/actions/` (scaffold the web half; `actions` has no web code yet): Review, Approve, Request changes, Merge when ready, Snooze, and Reassign or Assign owner (by whether the PR has an accountable human) as `Button`s in the shell's disabled-with-reason pattern: reason "arrives with reviewing (v0.2)" in one constant, tooltip and touch popover, accessible description, no handler that sends or queues anything, the keys `a`, `r`, `s` listed disabled with the same reason in the footer and the shortcut sheet through the existing table's `disabled` field. Stories for each state (the buttons, the draft, an agent PR without an owner, a narrow width); a test that no control calls anything. (FR-012, FR-013; AC-F05-2.1 and 2.2 are M2) (#52)

## Phase 5: User Story 3 - Open in GitHub / Azure DevOps (P1, M1)

- [x] T016 [P] [US3] One PR-URL builder: `webUrlOf(source, repo, number)` in `server/src/sections/connectors/domain/web-url.ts`, exported through `connectors/index.ts`, replacing `ranking`'s `prUrl` (`server/src/sections/ranking`) and `sync`'s `webUrlOf` (`server/src/sections/sync`), with `ranking` now depending on `connectors` in `sections.json`; both platforms, self-hosted addresses with a path (GitHub Enterprise Server, Azure DevOps Server collection), encoded project and repository names, never built from PR text. The web's two copies of `safeHref` (`web/src/sections/ranking`, `web/src/sections/activity`) become one in `@prdash/shared` that accepts http and https addresses with a host and nothing else (`javascript:`, `data:` refused), with a test per refused scheme. Unit tests over a table of sources. (AC-F05-3.1, FR-016) (#53)
- [x] T017 [P] [US3] The surface registry and its check: `scripts/check-open-in.ts` reads a small registry of PR surfaces (queue row, action column header, History details, review header, review box, Focus card), as `scripts/open-in-surfaces.json` and `scripts/check-open-in.ts` (History's own inline link now uses the shared component, which also lifts its 18 px touch target, #503; the web is under `web/src/sections/activity`) and fails when a built surface does not render `OpenInPlatform` or the registered compact link, or when a surface is registered as pending without the task id that owns it; wired into `npm run ci`. Pending today: review header and review box (F06), Focus card (F03 T015, `FocusCard.tsx`). (AC-F05-3.1, FR-015) (#53)
- [x] T018 [US3] Proofs for the surfaces that exist, `e2e/ranking/open-in.spec.ts` (`e2e/ranking`): on the fixture set (both platforms), the row's ↗ and the column header link have the right address, open a new tab (`target`, `rel`), and the app tab's address and selection do not move (History's link loses its "known short" exemption in `e2e/shell/screen-widths.spec.ts`, `e2e/shell`, and its e2e and unit tests say "Open in"); the row link stays out of the accessibility tree and tab order while the column link is the accessible one (F02 D8); at 390, 768 and 1440. Record in F03's and F06's task lists the line that carries their surface's proof (D4). (AC-F05-3.1) (#53)

## Phase 6: Proofs, visuals, docs and convergence

- [ ] T019 [US1] The readiness and column suites: `server/test/readiness-parity.test.ts` (every readiness-scenario PR through the real connectors, the real cache and the real queue: the checklist equals the mock's own merge state; the row, facts, view and column agree; SC-001, SC-002), `e2e/facts/readiness.spec.ts` (each fixture case rendered, unknown shown as "not known" with its cause, the first blocker in the summary, at three widths, axe in both themes), `e2e/ranking/action-column.spec.ts` (every control disabled with its reason, no request sent, keys listed disabled). (AC-F05-1.1; SC-001, SC-002, SC-003) (#52)
- [ ] T012 `ac-proof.json` for this feature declaring every AC and the success measures with the proof kind that is not Playwright (`unit`, `integration`, `check`), marking AC-F05-2.1 to 2.6 and SC-F05-1's action-id half as M2; `npm run check:ac` green. (all ACs) (#689)
- [ ] T013 [P] Retake the walkthrough visuals with `scripts/shoot-visuals.sh docs/visuals/F05-merge-readiness-and-actions`: the column with readiness expanded for a ready PR, a not-ready PR, a not-known PR; the disabled controls with a reason open. Extend `shots.tsv` and the walkthrough's deep links where a state cannot be reached. (Visuals) (#689)
- [ ] T014 [P] `server/test/readiness-no-write.test.ts`: drive the queue over both mocks (list, select, expand readiness, click Open in source) and assert the request logs hold no write; and the 500-PR test with readiness on stays within its budgets. (FR-014, FR-019, SC-F05-1 in part) (#689)
- [ ] T015 Docs: the walkthrough `docs/learn/review-queue.html` where behaviour changed (an unknown line, the disabled reason, "not known" in the header), `docs/features/README.md` F05 row linked to this folder, the F02 spec's FR-007 and edge cases for the "no required checks is ready" change, the `facts` and `actions` rows of `docs/architecture.md` if structure moved, `docs/criteria-facts.md` regenerated. (Docs) (#689)
- [x] T021 [US1] Keep the rules in the PR cache: migration 16 (`pull_request.merge_rules`, `policy_requirement.settings`, JSON, nullable) and `server/src/sections/storage/adapters/sqlite-pull-request-store.ts` store and read `PullRequestDetail.mergeRules` and each policy's `approvalsRequired`, `authorCounts`, `codeOwnerReview` and `requiredReviewers`; before this the cache dropped them, so the queue could not see what T003 and T005 read. A row written before this has no `mergeRules`: readiness treats it as not read yet, never as none. Round-trip tests. (AC-F05-1.1; gap G2) (#52)
- [x] T022 [US1] Paging of the checks on one head commit: a head commit with more than 100 checks reads the rest in `server/src/sections/connectors/adapters/github/pull-request.ts` (`PR_MERGE_STATE_QUERY`, up to five pages, then a warning) and the readiness scenario gains such a PR (over 100 reported checks, some required) so a required check on the second page is flagged required and a truncated read leaves `complete: false` without marking a check required that was not seen; extend the GitHub mock's `contexts` paging with `after` and a test over the readiness scenario. The mock gains `repeat` on a scenario check (more checks than a page without a thousand lines of JSON) and reads the rollup page from the query's own `contexts(first:, after:)`; the scenario gains `rd-many` (120 checks, a required one on page 2, protection hidden) and `rd-many-more` (520 checks, a required one on the sixth page: five pages are read, a warning is logged, and nothing unseen is marked required); tests in `server/src/sections/connectors/test/github-merge-state.test.ts`, `mocks/github/test/readiness-scenario.test.ts` and `mocks/github/test/scenario.test.ts`. Added from the owner's review of T004. (AC-F05-1.1; gap G3) (#52)
- [ ] T023 [US1] A BEHIND state in the GitHub mock and its readiness case: a PR scenario field (`behind`) that makes `mergeStateStatus` `BEHIND` (and `BLOCKED` when strict required checks are on), a row in `mocks/scenarios/readiness.json` and `readiness.expected.json`, and the plan's case table (P3) gains the row "the branch must be up to date and is behind": the `upToDate` line is not met (not "not known" as in M1, where `upToDate` is `unknown`); `readinessOf` reads it from the merge state the connector passes (a neutral `behind` flag on the PR detail, additive and optional), with its tests. Added from the owner's review of T004. (AC-F05-1.1; FR-010) (#52)
- [ ] T020 `/speckit-converge` at the end of the feature; gaps become tasks and `/speckit-github-sync` turns them into sub-issues; repeat until Converged. (all) (#689)

---

## Dependencies and order

- T001, T002, T016, T017 are independent and can start at once. T003 and T005 wait for T002 (and T001 for their tests); T004 waits for T001 and decides how T003 reads required-ness (T003 may land its other reads first).
- T006 needs only T002's types for its test data and can start after T002; the connectors' output is not needed to write it. T007 waits for T006 and #673. T008 waits for T006 and T007.
- T009 and T010 are independent of the server tasks (they need the `Readiness` type from T002/T006); T011 waits for T008, T009 and T010.
- T018 waits for T016 and T011. T019 waits for T001 to T011. T012 to T015 after their tests; T020 last.

## Slices to tasks

| Issue | Slice | Tasks | ACs |
|---|---|---|---|
| [#52](https://github.com/wdonaldson/side-car/issues/52) | Merge readiness checklist and action column (read-only) | T001 to T011, T019 | AC-F05-1.1; the disabled presentation of US2 |
| [#53](https://github.com/wdonaldson/side-car/issues/53) | Open in GitHub / Azure DevOps on every PR surface | T016 to T018 | AC-F05-3.1 (queue row and column header; the other three surfaces carried by F06 and F03, D4) |
| new | Proofs, visuals, docs, converge | T012 to T015, T020 | all |
| #54, #55, #83, #135 | M2 actions | none in this plan | AC-F05-2.1 to 2.6, SC-F05-1 |

## Coverage of requirements

| Requirement | Task |
|---|---|
| FR-001 | T009, T011 |
| FR-002 to FR-008, FR-010 | T006, T009 |
| FR-009, FR-011 | T006, T007, T008 |
| FR-012, FR-013 | T010 |
| FR-014 | T014 |
| FR-015 | T017, T018 (and F06, F03 for their surfaces) |
| FR-016 | T016 |
| FR-017, FR-018 | T009, T011 |
| FR-019 | T008, T014 |
| FR-020 | M2 |

## Later (M2, not built from this plan)

Each becomes tasks in a plan amendment when M1 is converged; listed so none is lost:

- **#54 connector write path**: actionId-gated posting; the `@TM-WRITE-IMPORT` guard allows `connectors/adapters` (and only that folder), per the note on the epic from F01 #266. (AC-F05-2.6, SC-F05-1)
- **#55 single-PR actions**: approve and request changes behind `review`'s one approval policy (viewed files, own PR, accountable owner, required checks green: the readiness fact is one input), merge when ready, snooze (F03's local state), reassign and assign owner; an approval records its head commit and shows when the head moves. (AC-F05-2.1, 2.2, 2.4, 2.5)
- **#83 and #135**: the confirmation (what happens, who sees it, can it be undone; `↵` sends, `esc` cancels), the verb on the primary button, shortcuts that do what they say, Undo. (AC-F05-2.3, UX-17, UX-25, UX-27)
- **Connector reads**: auto-merge and auto-complete state (`readiness.autoMergeOn`, G10); GitHub code-owner review evaluation once sync caches ownership rules (DEP-3, G7).

## Paused

Nothing is paused. The plan awaits the PO's approval at the spec and plan gates; no code is built before it.
