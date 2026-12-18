---
description: "Tasks for F02 Full queue and ranking"
---

# Tasks: F02 Full queue and ranking

**Input**: [spec.md](spec.md), [plan.md](plan.md), [data-model.md](data-model.md)

**Epic**: [#3](https://github.com/wdonaldson/side-car/issues/3). **Synced 2026-12-16** (sync after PR #223 merged): ten sub-issues were created and attached (#317 to #326; four of them are children of #40), the existing #39, #40, #41, #155 and #192 were reused, and every task now ends with `(#N)`. This file is the plan's task breakdown, with the PO's answers (PR #223) applied; the owner accepted the proposed defaults for questions 1 to 4 and 10, so no question is open. A task is done when the PR that says `Closes #N` merges.

**State legend** (honest about what already exists; some of F02 was built before it was planned):

- `[x]` **done**: merged to `main`.
- `[ ]` with **Partial**: some of it is built and the rest is named. Where the built part is "draft", it is on the branch `f02-queue-screen` (no PR, not merged, built before this spec): it is a starting point to bring up to this task list and review, not delivered work.
- `[ ]` with nothing: not started.

**Tests**: required. Pure logic is written test-first by section; every AC gets a tagged proof `@AC-F02-x.y` (Playwright against the mocks by default; `unit`, `integration` or `check` as declared in `ac-proof.json`, added by T033). Existing and draft tests title their AC as `[AC-F02-x.y]` because the spec was not merged; T015 and T027 retag them.

**Prerequisites outside this feature** (tracked elsewhere): F01 (#35 to #38, #154: the cache, change events, identity), F04 facts, F07 conversations, F14 metrics (p75), F11 (settings UI for weights and retention), F18 (shell and primitives, built), the perf-500 harness (#203, built), the mock platforms (#144, built).

## Format: `[ID] [P?] [Story] Description (issue)`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1 ranked queue, US2 why, US3 views, US4 search and keys, US5 performance, US6 teams, US7 History

---

## Phase 1: Contract and port (blocks the queue stories)

- [x] T001 [US1] The queue API contract in `packages/shared`: `QueueItem` (platform, repo, number, title, author with human or agent and directing human, wait and p75, size and budget, risk and where it came from, AI state as findings, none, not run or skipped with a reason and never "clean", checks, approvals, threads, conflict, new commits, replies waiting, stack, work item, score and factors), `QueueQuery` (view, q, source, risk, author, limit, offset), `QueueResponse` (items, total, every view with its count, all), `GET /api/v1/queue`, the client method, TypeBox validation. Checked against the owner's accepted defaults for questions 1 to 4 (epic #3, 2026-12-16); tests in `packages/shared/test/queue.test.ts`. Per data-model.md "The queue API shape": `QueueItem.ai`, `QueueItem.p75From`, `QueueResponse.views`. (#317)

- [x] T002 [US1] The queue read model in `ranking`: `QueueReadPort`, view selection, filters (source, risk, author, text), ordering by score then wait then number, paging with a cap, counts per view that ignore the filters, read-only (non-GET is 404). Test-first. A search covers every open PR, not only the current view (decision 7), and can match extra text the adapter supplies, such as cached comments. Tests in `server/src/sections/ranking/test/queue.test.ts`; the tie order is AC-F02-1.4. (#317)

- [x] T003 [P] [US1] The fixture adapter, development and e2e only, never wired in the product: 50 fictional PRs across 3 GitHub organisations and 2 Azure DevOps projects, carrying their own order and factors, every AI state, agent PRs with and without an owner, PRs over their size budget, PRs past p75 and a PR in a team with no p75. Its factors move to the real scorer once T006 lands. Tests in `server/src/sections/ranking/test/fixture-queue.test.ts`. (#317)

## Already delivered: History, read side (US7)

- [x] T004 [US7] History typed API: `GET /api/v1/history` and `/history/entry`, shared schemas, the `history-store` contract 1.0.0 (`ClosedPrStore`, `PrSnapshot`), the in-memory store, a dev fixture and the read model in `activity` (newest first, filters by outcome, source, repo and date, title search, read-only detail with the user's comments, votes and AI findings as they were). Merged in #210. Proves AC-F02-7.2 on fixture data. (#192)

- [x] T005 [US7] The History screen: list, filters in the address, search, read-only detail, empty, loading and error states, three layouts, stories, `e2e/shell/history.spec.ts` at 390, 768 and 1440 with both platforms' fixture PRs. Merged in #210. Proves AC-F02-7.4 on fixture data. (#192)

**Checkpoint**: the queue has a contract, a read model and a fixture; History's read side is merged.

---

## Phase 2: User Story 2 - Why it is ranked here (P1)

**Goal**: a pure scorer whose breakdown sums to the score, with weights from settings.

- [x] T006 [US2] The scorer: `score(inputs, weights)` in `ranking/domain`, a registry of the nine signals (age relative to p75, blocking, required reviewer or code owner, replies waiting, checks, size penalty above budget, agent with no owner, AI risk or raised, new commits since my review), `score` defined as the sum of its `factors`. Test-first with snapshot tests on fixture PRs and a property test that the points sum to the score. Proof `@AC-F02-2.1`. Each signal is a fraction of its weight rounded to whole points (age: the weight times the wait over the p75, up to twice, only once past it; checks: green adds, running subtracts, failing subtracts four times); the score is not clamped. Tests in `server/src/sections/ranking/test/score.test.ts`. (#39)

- [ ] T007 [US2] Weights as settings: `ranking.weight*` and `ranking.defaultP75Hours` registered through the settings registry (Global only in v0.1, decision 6; weight defaults from the prototype's numbers, the owner's decision 1: the prototype's numbers on an unbounded scale; `ranking.defaultP75Hours` is 24 working hours, decision 5), read only through the resolver; changing one re-ranks and re-explains; the change goes to the Activity log. Needs F11's settings UI for the screen half. Proof `@AC-F02-2.2`. **Partial**: the ten keys are registered (`server/src/sections/ranking/domain/weights.ts`, `registerRankingSettings`, `readRankingSettings`; Global only, weights `>= 0` on an unbounded scale, default p75 24 hours above zero), read through the resolver, with the prototype's numbers as defaults and unit tests; a change reaches the Activity log through the settings section's `onChange`. Key names follow the registry's `<section>.<name>` rule (`ranking.weightAge`, not `ranking.weight.age`). The re-rank half is done: `createQueue({ port, settings })` scores every read with the weights and the default p75 in force, read through the resolver, so a changed weight re-ranks the next read and re-explains each breakdown (a PR held to the default p75 follows `ranking.defaultP75Hours`); proof `@AC-F02-2.2` in `server/src/sections/ranking/test/reweigh.test.ts`. `QueueRecord` gains an internal `requiredReviewer` the scorer needs. The real service passes `settings` when T020 wires the cache adapter; the dev fixture keeps its own scores. Left: the screen half, which is F11's Settings screen (the queue tab). (#318)

- [x] T008 [P] [US2] AI raises, never lowers: the AI signal takes the AI state and returns points only; a test shows that for each AI state (findings with counts, none, not run, skipped) the risk tier is unchanged and findings add points. Proof `@AC-F02-2.3`. `rescore(item, extras, weights)` changes only `score` and `factors`; `risk` and `riskFrom` are the facts section's. Tests in `server/src/sections/ranking/test/ai-raises.test.ts`. (#39)

- [x] T009 [P] [US2] The two rules that had no AC id: ties sort by wait, then number (AC-F02-1.4); a team with no p75, or a PR in no team, is held to the Global default of 24 working hours and the breakdown says so (AC-F02-2.4). Test-first. Proofs `@AC-F02-1.4`, `@AC-F02-2.4`. "Working hours" are the active-hours window (AC-F00-9.5) unless F14 overrides. `heldTo(teamP75, default)` decides which p75 applies; the scorer's label says "the default 24h" when it is the default. Tests in `server/src/sections/ranking/test/p75.test.ts`. (#39)

**Checkpoint**: US2 works on fixture PRs from both platforms.

---

## Phase 3: User Stories 1 and 3 - The queue screen and its views (P1, P2)

**Goal**: the three-column Full queue on the typed API, with every view, every row cell and the keyboard flow.

- [x] T010 [US3] Views as data in `ranking/domain/views.ts` (My queue: waiting on me, raised by auto-review, replies waiting on me, my teams, my PRs needing action, low-risk fast path; Attention: past p75 wait, unowned agent PRs, over size budget, ready to merge; Sources: GitHub, Azure DevOps, agent-authored, all open); each count is the length of the same predicate that selects the rows. Proofs `@AC-F02-3.1`, `@AC-F02-3.2`. The predicates are the spec's table "The views"; "waiting on me" is the owner's decision 2: I, or a team I am in, is a requested reviewer, including a re-request after a push, and I have not responded since the last push; mentions and unanswered replies are in "Replies waiting on me". Built: `server/src/sections/ranking/domain/views.ts` holds the fourteen views as data (`VIEWS`: label, group, hint and one `matches` predicate over the row and its `ReviewFacts`); `membership`, the sidebar counts and the rows a view shows all use that one predicate, and `waitingOnMe` is decision 2 (requested me or a team I am in, a re-request counts, not responded since the later of the last push and the last request). The read port now supplies facts (requests, my last response, last push, mentions, authorship) and no longer a list of view ids; the fixture does the same. Unit proofs `[AC-F02-3.1]` and `[AC-F02-3.2]` in `test/views.test.ts` (every predicate, every view of the 50-PR fixture holds a PR and its count is its row count); the screen-level proof of AC-F02-3.2 (the row shows its wait and the threshold) is T015. (#320)

- [x] T011 [US1] The Full queue screen: three columns (views left, ranked cards middle, details right), resizable on a desktop (AC-F18-3.5), a drawer for the details on a tablet, one pane at a time on a phone with "Views" and "Back to the queue", filters (source, risk, author) in the address, loading, error with retry, an empty queue ("connect a source"), an empty view ("show all open") and no match, `renderAside` on `CardList` so a row's link is not inside its option (D8), stories for every state. Merged in the #321 PR: `web/src/sections/ranking` (`QueueScreen`, `queue-model`), registered by the shell (`web/src/shell`, `web/src/main.tsx`) with `layout: 'panes'`, `renderAside` on `CardList` (`web/src/ui`), the fixture queue served by the dev server (`server/src/bin/dev.ts`), stories for every state. (#321)

- [x] T012 [US1] Each row shows score, title, platform, repo and number, ↗ open in source, the author with the directing human or "no owner", risk, size (and over budget), merge readiness (checks, approvals, threads, conflict), AI state in words, and the wait with a bar against p75. Links shown only when `https:`. When the middle column narrows the lowest-priority cells hide first (labels, then size, then age; title, status and AI state never hide) and on a phone the rows are cards (AC-F18-3.5, F18 decision 3 and T015). Proof `@AC-F02-1.3`, and `@AC-F18-3.5` for the cell hiding. Merged in the #321 PR: `QueueCard`; the labels and size hide by the list column's width (container query), only beside other panes; a phone card shows all. Proofs in `e2e/ranking/queue.spec.ts`. (#321)

- [x] T013 [US1] The details column: merge readiness, AI review (the four states, "no findings" worded as no approval and no sign of safety), waiting against p75 with the Global-default note, "Ranking and provenance" listing every factor with its points and the total, written by, directed by, work item, risk tier from, stack. Reads the scorer's factors once T006 lands. Proofs `@AC-F02-2.1`, `@AC-F02-1.1`. Merged in the #321 PR: `QueueDetail` over `detailModel` (unit-tested). Factors are the fixture's until T006. (#321)

- [x] T014 [US1] `n` selects the top PR of Waiting on me from any view and shows it; `j` and `k` move; the selection and the address agree. Proof `@AC-F02-1.2`. Delivered with the screen in #388 (`n`, `j`, `k`, the selection in the address) and proved in `e2e/ranking/queue.spec.ts`. (#322)

- [x] T015 [US1] Proofs for US1 and US3 at 390, 768 and 1440 with axe in both themes, no sideways scroll, 44 px targets, tagged `@AC-F02-1.1`, `1.2`, `1.3`, `3.1`, `3.2`, with evidence screenshots; no Chromium-only assumptions (the WebKit job runs them). Merged in the #321 PR: 78 tests in `e2e/ranking/queue.spec.ts`, tagged `@AC-F02-x.y`, evidence in `docs/evidence/321`; the two `e2e/shell` specs that assumed the shell's placeholder queue follow the real screen. The WebKit pass runs in CI (local WebKit cannot click in this environment). (#321)

**Checkpoint**: the M1 screen works end to end on fixture data.

---

## Phase 4: User Stories 4 and 5 - Search, keys and speed (P3, P1)

- [x] T016 [US4] The search index: a derived FTS5 table `search_doc` (title, repo, number, author, work item, comment text; migration 9 in `server/src/sections/storage/migrations/index.ts`, adapter `server/src/sections/storage/adapters/sqlite-search-index.ts`, port `SearchIndex` in `packages/contracts/src/search-index.ts`), kept by a change-event consumer and a `search.index` worker job (`server/src/sections/ranking/domain/search-index.ts`, `server/src/worker-handlers.ts`), rebuildable from the cache, escaped all-words queries (each word quoted and matched at the start of a word). Test-first (the pause test in `server/src/sections/service/test/background-pm2.test.ts` counts the new job). Proof `@AC-F02-4.1`. Not yet read by the queue: the cache adapter that serves the queue from it is T020. Per data-model.md "Search index": `search_doc.title`, `search_doc.comments`. (#41)

- [x] T017 [US4] `/` focuses the top-bar search (there is no queue-local one), typing lists the matches across all open PRs, not only the current view, and matches the author too (decision 7), Esc clears, "no match" is not an empty queue. Proof `@AC-F02-4.1`. **Partial**: the shell focuses the search on `/` (F18, merged) and the queue searches all open PRs. Web half done in the live-search PR: on the Full queue typing lists the matches as you go (the shell's `Shell.tsx`, `web/src/shell`, replaces the address after a 200 ms pause; Enter still searches from any other screen), Esc clears the search and the filter, the author matches, "no match" is said. Proof `e2e/ranking` `@AC-F02-4.1` (title, repo, number, author). Comment text: the dev fixture's first PR carries a cached comment (`server/src/sections/ranking/adapters/fixture-queue.ts`), and an `@AC-F02-4.1` test in `e2e/ranking` finds it by a word that only the comment holds, without showing the comment; the domain match is proved in `server/src/sections/ranking/test`. (#41)

- [x] T018 [P] [US4] The key table: `j k enter n a r s x g / f h` as one table feeding the footer hints, the Shortcuts sheet and the handler; `a` ignored while Approve is blocked; keys that need later features shown in the footer, disabled, with the reason ("arrives with reviewing"; the owner's decision 4). Proof `@AC-F02-4.2`. Merged in the #322 PR: `web/src/sections/ranking/queue-keys.ts` is the one table (`j / k`, Enter, `n`, `f`, `h`, and `a r s x g` disabled with their reason); the footer (`ShortcutHints`), the `?` sheet (`Shortcuts`) and the handler in `QueueScreen` all read it; `ScreenKey` (`packages/shared`) and `ShortcutRow` (`web/src/shell`) gain `disabled`, shown in the footer and the `?` sheet. `/` is the shell's. (#322)

- [x] T019 [P] [US5] Performance: 500 rows re-render after new data in under 100 ms on the perf-500 harness with a CPU throttle for the 2020-era laptop, and keyboard focus survives the re-render. Memoised rows first (`web/src/sections/ranking`), windowing only if measured; the focus half is proved in `web/src/ui` (the CardList test). Proof `@AC-F02-5.1`. Merged in the #323 PR: memoised rows (`QueueCard`, `OpenInSource` compare by value), and the proof `e2e/perf/queue-screen.perf.ts`, run by `npm run perf` and declared in `ac-proof.json`, plus a non-timing smoke in `e2e/ranking` (how and where it is measured: plan D11, "Measured"). Median 67 ms at a 4x CPU throttle. (#323)

---

## Phase 5: Real data (needs F01, F04, F07, F14)

- [ ] T020 [US1] The cache adapter for `QueueReadPort` (`server/src/sections/ranking/adapters/cache-queue.ts`): rows from the PR cache through `createVisiblePrs` (F01) for the signed-in person, mounted in the real service (`server/src/service-handlers.ts`, passed through by `startService` in `server/src/sections/service`) with History over the real closed-PR, Activity and interaction stores (empty state when they hold nothing, never the fixture). What F04, F07 and F14 will supply is marked unknown until then (plan D5a); the contract tests that run on the fixture adapter run on it too. The queue item schema gains explicit `unknown` for risk, replies waiting, new commits, approvals needed and conflict, and checks gain `none` (`packages/shared`, `web/src/sections/ranking`); `ranking` gains `sync` as a dependency (`sections.json`, `docs/architecture.md`). Proof `@AC-F02-1.1` in `e2e/ranking/real-queue.spec.ts` (the stack is `server/test/support/real-stack.ts`) and `server/test/ranking-cache-queue.test.ts` and `server/test/real-queue.test.ts`: a real service and worker over the mocks, a source added, a sync, the PRs in the queue. (#324)

- [ ] T021 [US2] The p75 per team from `metrics` with the Global default when there is none, flagged `p75From` in the item. **Partial**: until F14 every PR is held to the Global default with `p75From: default` (AC-F02-2.4); the per-team half is blocked by F14. The size budget is the setting `ranking.sizeBudget` (Global default 400 changed lines, overridable per scope), resolved for the PR's repo in `server/src/sections/ranking`. (#324)

- [ ] T022 [US1] "Waiting on me" and the other view predicates over real facts, as the spec's table "The views" defines them (owner decision 2), on both platforms' concepts (requested reviewer, required reviewer, team and group requests) in `server/src/sections/ranking/domain/views.ts`. A view that needs a fact that is unknown leaves those PRs out and its hint says how many and why (plan D5a). Proof `@AC-F02-1.1` in `e2e/ranking/real-queue.spec.ts` through the mocks and the real sync; the full 50-PR fixture proof stays on the fixture adapter. The views over F04, F07 facts are blocked by those sections. (#324)

**Checkpoint**: the queue is real.

---

## Phase 6: User Story 7 - History, the rest (P1)

- [x] T023 [US7] The interaction record: `pr_interaction` rows (migration 8, `server/src/sections/storage/migrations/index.ts`; adapter `server/src/sections/storage/adapters/sqlite-interaction-store.ts`; port `InteractionStore` in `packages/contracts/src/history-store.ts`) and a recording port, `createInteractionRecorder` in `server/src/sections/activity/history/domain/interactions.ts`, that each later feature calls for viewed or reviewed a file, snoozed, pinned and assigned (and later commented, replied, approved, voted and the rest, which History reads from the Activity log until they record here too). A closed PR the user never interacted with never appears. Proof `@AC-F02-7.1`. The owner's decision 10: v0.1 ships with what M1 records, which is viewed files, pins and assignments; the features that do those call the port as they land. Per data-model.md "History": `pr_interaction.kind`, `pr_interaction.at`. (#192)

- [x] T024 [P] [US7] The SQLite `ClosedPrStore` adapter (`server/src/sections/storage/adapters/sqlite-closed-pr-store.ts`) and its migration 7 (`server/src/sections/storage/migrations/index.ts`, the `activity` section's `CLOSED_PR_SCHEMA`), passing the store's contract suite (`server/src/sections/activity/test/closed-pr-suite.ts`) that the in-memory adapter passes too. Per data-model.md "History": `closed_pr.snapshot`, `closed_pr.fetched_at`. (#192)

- [ ] T025 [US7] Close and reopen: when sync sees a tracked PR close, write `closed_pr` once with the final state fetched once and remove it from the queue; when it is reopened, remove the row and return it to the queue. No polling of closed PRs (checked against the mock request log). Proof `@AC-F02-7.3`. Blocked by F01. **Done** (`server/src/sections/sync`, `server/src/sections/storage`, `server/src/sections/connectors`): `sync` writes the `closed_pr` row once when a cached PR it held open closes (final state from the detail it fetches for that change; merged or closed on GitHub, completed or abandoned on Azure DevOps; the user's own comments and votes in the snapshot), removes it when the PR reopens, and leaves a closed PR out of its queue unless it changed after it was cached; the Azure DevOps connector no longer reads the threads of a PR that is not open. `server/test/sync-closed-pr.test.ts` proves it through the real cycle against both mocks, counting the mock request log (no request about a closed PR after its closing). The snapshot's AI state is `not-run` with no findings: freezing the findings a review had at the time of closing is not covered here. (#192)

- [x] T026 [P] [US7] Retention: `history.retentionDays` (Global setting, default 180, decision 11) registered through the registry (`server/src/sections/activity/history/domain/retention.ts`), a daily recurring `history.prune` job in `server/src/worker-handlers.ts` (the pause test in `server/src/sections/service/test/background-pm2.test.ts` counts it), and each run writes one Activity entry (a `system` entry, event `history-pruned`, so the Activity contract moves to 3.0.0 in `packages/contracts/src/activity.ts`). Proof `@AC-F02-7.3`. Per data-model.md "Settings keys": `history.retentionDays`. (#192)

- [x] T027 [US7] Retag `e2e/shell/history.spec.ts` `@AC-F02-7.2` and `@AC-F02-7.4`: only the tests that cover a clause of the AC carry the tag (the list, filters, search, read-only detail and AI state for 7.2; the layout, accessibility and touch-target tests for 7.4). The empty-state, the failed-load, the phone-Back and the left-History tests keep their titles without an AC, so AC-F02-7.1 (the interaction flow, T023) and AC-F02-7.3 (reopen and fetch once, T025; retention, T026) stay unproven until their own proofs land. Moving the file to `e2e/activity/` is T038. Delivered first under `[AC-F02-7.x]` titles in #210. (#192)

---

## Phase 7: User Story 6 - Teams (P1; needs F01's directory)

- [ ] T028 [US6] Seed app teams from platform teams and groups with members and owned repos (CODEOWNERS, branch policies) on first sync, from both mocks. Proof `@AC-F02-6.1`. **Not started**. Per data-model.md "directory": `team.origin`, `team_member.source_account_id`, `team_repo.evidence`. (#155)

- [ ] T029 [US6] The user adds or removes a member or a repo from either platform (no lead role, decision 9); the change goes to the Activity log. Proof `@AC-F02-6.2`. **Not started**. Per data-model.md "directory": `team_member.removed`, `team_repo.removed`. (#155)

- [ ] T030 [US6] Sync merge: seeded rows update, manual rows and removals stay, disagreements become conflicts shown to the lead. Test-first (`team-merge.ts`). Proof `@AC-F02-6.3`. **Not started**. Per data-model.md "directory": `team_conflict.kind`, `team_conflict.resolved_at`. (#155)

- [ ] T031 [US6] The teams editor in the web, in Settings under Teams (decision 9: anyone using the single-user local app can edit, no lead role; the p75 belongs to the app team), in the shared layout, at three viewports, stories for each state. Needs F11's Settings screen. **Not started**. (#325)

- [ ] T032 [US6] Teams feed My teams, the team's p75 and ownership facts (F17) and Team health. Proof `@AC-F02-6.2`. **Not started**. (#155)

---

## Phase 8: Polish

- [ ] T033 `ac-proof.json` declaring the proof of every AC and SC above, `check:ac` green. **Partial** (`web/src/sections/ranking`, `server/src/sections/ranking` and `server/src/sections/storage` tests, `specs/002-full-queue-and-ranking/ac-proof.json`): the server tests that titled their AC `[AC-F02-x.y]` are retagged `@AC-F02-x.y`, so `check:ac` now sees AC-F02-1.4, 2.3, 2.4 and 4.1's unit proofs; AC-F02-5.1's perf proof is declared (`e2e/perf/queue-screen.perf.ts`). Left, each when its task lands: AC-F02-2.2 (T007), 6.1 to 6.3 (T028 to T032), 7.1 and 7.3 (T023 to T025); SC-F02-1 is measured in the pilot, not in CI. (#326)

- [x] T034 Retake the walkthrough visuals in `docs/visuals/F02-full-queue-and-ranking/` with `scripts/shoot-visuals.sh`, and the History shots; the epic's Visuals table lists the History shots too (decision 12; the PO edits the epic). Done: all seven shots in `shots.tsv` retaken from the walkthrough on `main` after the History move, each looked at: the queue (Waiting on me, Why it's ranked here, Past p75 wait) and History (list, read-only PR, filtered to Azure DevOps abandoned, tablet). The two phone shots stay commented out in `shots.tsv`, as before. The epic's Visuals table is the PO's to edit. (#326)

- [x] T035 Update `docs/architecture.md` for `ranking`'s ports and the FTS index, and the section table for `activity` and `directory`. Done: a "Ranking's ports and the search index" subsection (`QueueReadPort`, `SearchIndex`, `search_doc`, the consumer and catch-up) and the `ranking`, `activity` and `directory` rows. (#326)

- [ ] T036 `/speckit-converge`: every AC proven, spec status updated, the owner asked to close the epic. (#326)

---

## Dependencies and order

- T001 to T003 block T006 to T015 (the screen needs the contract); T004 and T005 are done.
- T006 blocks T013's real breakdown; T007 needs F11's settings UI; T008 and T009 follow T006.
- T016 and T017 follow T002; T018 and T019 follow T011.
- T020 to T022 are partly unblocked: F01's cache is read now and what F04, F07 and F14 will supply is marked unknown (plan D5a); the rest is blocked by F04, F07 and F14.
- T023 follows F05 and F06 for most interaction kinds; T025 follows F01.
- US6 (T028 to T032) needs F01's directory (and F11's Settings screen for T031); it can run beside everything after Phase 1.
- T039 (the shell's registration seam) comes before T011 and T038.

## Mapping to the existing sub-issues

| Issue | Tasks | Note |
|---|---|---|
| #39 | T006, T008, T009 | with AC-F02-1.4 and 2.4 |
| #40 | T010 to T015, T018, T019 | L, kept as the parent slice; split into four child sub-issues (decision 14): views and counts (T010); screen, rows and details (T011 to T013, T015); Next PR and key table (T014, T018); 500-PR performance (T019) |
| #41 | T016, T017 | |
| #155 | T028 to T030, T032 | body corrected to 6.x by the PO (decision 8; the re-pull shows it) |
| #192 | T004, T005 (done), T023 to T027, T037, T038 | still open: partly delivered by #210 |
| #317 | T001 to T003 | Queue API: typed contract, read port and fixture adapter (sub-issue of #3) |
| #318 | T007 | Ranking weights as Global settings |
| #319 | T039 | Shell registers sections' screens |
| #320 | T010 | child of #40: views and counts |
| #321 | T011 to T013, T015 | child of #40: screen, rows and details |
| #322 | T014, T018 | child of #40: Next PR and key table |
| #323 | T019 | child of #40: 500-PR performance |
| #324 | T020 to T022 | Queue read adapter over the cache |
| #325 | T031 | Teams editor |
| #326 | T033 to T036 | F02 proofs declared, visuals retaken, docs updated |
| #412 | T040 | Details pane offers a way back when the selected PR left the view |
| #413 | T041 | A source offline or rate limited keeps its rows, proved |
| #414 | T042 | `ranking` logs under `prdash:ranking:*` |

---

## Phase 9: Convergence

`/speckit-converge` on 2026-12-16, run against `main` (the parked queue draft is not on `main`). Every existing task was checked, including the two marked done (T004, T005: the merged History code, its unit and e2e tests, and the constitution's read-only, hostile-text and AI-state rules all hold). Gaps found (T038 and T039 were added with the PO's answers): the Full queue is an empty-state placeholder on `main` (covered by T001 to T003, T010 to T015), no queue route exists (T001, T002), the History retention `prune` has no caller and no setting (T026), the History tests title their AC without a tag (T027), and `docs/features/README.md` still said "once pulled" (fixed in this PR). Those are tracked by the tasks named. One finding was not tracked (T037) and two tasks follow from the PO's answers (T038, T039):

- [x] T037 [US7] History's date filter offers presets (any time, 7, 30 or 90 days) plus a custom from and to range, where AC-F02-7.2 says "filters by ... date" (decision 15). The range is in the address (`days=range&from=&to=`), is whole local days with both ends included, and is validated so from is not after to (`web/src/shell/app/history-range.ts`, test-first; `web/src/shell/app/HistoryScreen.tsx`); proved at three viewports in `e2e/shell/history.spec.ts` (the keyboard check in `e2e/support/a11y.ts` now allows a date field its own Tab stops). Per AC-F02-7.2. (#192)

- [x] T038 [US7] Move the History screen into its section: `HistoryScreen`, its fixtures, stories and tests from `web/src/shell/app/` to `web/src/sections/activity/`, registered by the shell through T039, and `e2e/shell/history.spec.ts` to `e2e/activity/history.spec.ts`, with no behaviour change (the same tests pass). Per decision 13 and FR-016; `check:sections` stays green. Follows T039. (#192) Built: the shell (`web/src/shell`) no longer names `HistoryScreen`; `web/src/sections/activity/index.ts` exports `historyScreen` and `web/src/main.tsx` lists it. The screen takes `ScreenProps` (the shell now also passes `back` and `backTo`, optional in `packages/shared/src/screens.ts`), draws no title (the shell does), and keeps its styles in `history.css`. A section may not import the shell, so its tests and stories use `history-harness.tsx`, a stand-in that keeps the place in the address; the shell's own run of the registration is `e2e/activity/history.spec.ts`. `activity` now lists `ui` in `dependsOn` (`sections.json`, `docs/architecture.md`, ADR-0023).

- [x] T039 [US1] The shell's registration seam for sections' screens: a table of `{ tab, label, component, keys }` that each section exports from `web/src/sections/<section>` and the shell route table reads, in place of `Screens.tsx` naming screens; any `sections.json` dependency change needed for it, with `check:sections` green. Decision 13 and FR-016. Proof: the shell's route-table run (F18 T012) finds the registered screens. Built: `ScreenRegistration`, `ScreenProps` and `ScreenKey` in `packages/shared/src/screens.ts` (types only, so a web section can write them); the shell takes `screens` (`<Shell screens={...}>`, composed in `web/src/main.tsx` like `settingsPanels`), draws the header and Back link, passes `api`, `place`, `go` and `replace`, and adds the screen's keys to the `?` list and footer hints while it is shown (`web/src/shell/app/screen-table.ts`). A duplicate tab, a tab the shell owns or a label that differs from the navigation name throws at start-up. No `sections.json` change was needed: the shell imports no section; the composition root does. The shell's own Focus, Full queue, Team health and History screens stay as fallbacks until their sections register (T011, T038). (#319)

---

## Phase 10: Convergence

`/speckit-converge` on 2026-12-17, run against `main` after the queue screen (#388), the key table (#389), the performance proof (#393), live search (#394) and the FTS index (#378) merged. Every existing task was checked, including the ones marked done. The Full queue, the scorer and breakdown, the views and counts, the key table, the 500-row timing, search over title, repo, number, author and work item, and the registration seam all hold against their ACs and the constitution. Still open as tasks already in this file, not repeated here: T007 (weights in Settings), T017 (the comment-text proof), T020 to T022 (the real adapter), T025, T028 to T032 (teams and History's close and reopen), T033 to T036 (proofs declared, visuals, docs), and B's T037 and T038 (in flight). Three gaps were found, all on the queue: two edge cases from the spec and one constitution rule.

- [x] T040 [US1] The details pane for a PR that left the view offers a way back at every width: a "Back to the list" button that drops `sel` and returns focus to the list, and "Show all open" when the view is not All open (a phone's close button stays). The pane already says "That PR is not in this view"; the spec's edge case says it also "offers to go back". Prove at 390, 768 and 1440 with axe in both themes, in `e2e/ranking`, per Edge Cases, "A PR leaves the view while it is selected" (partial). Delivered: the "not in this view" message has "Back to the list" (drops `sel`, focus returns to the first row) on a tablet and desktop, and "Show all open" when the view is not All open; a phone keeps its "Back to the queue". Proof in `e2e/ranking` at 390, 768 and 1440 with axe in both themes. (#412)

- [x] T041 [US1] A source that is offline or rate limited keeps its rows: with the sync status stubbed as stale or failed for one source, the queue still lists that source's rows and the other's, the counts do not change, and the Synced chip names the source and its age; at 390, 768 and 1440, in `e2e/ranking` on the mocks. Per Edge Cases, "A source that is offline or rate limited" (partial: nothing proves it). Delivered: three `e2e/ranking` tests (stale, failed, partial) answer the sync status route for one Azure DevOps source and show the queue's rows, counts and both platforms unchanged, the chip naming the source and its age, and no error or empty state; at 390, 768 and 1440, with nothing edited in `sync`. (#413)

- [x] T042 [US1] `ranking` logs under `prdash:ranking:queue` (the read: view, number of filters, rows, duration; never the search text or PR text) and `prdash:ranking:search-index` (the consumer's catch-up: events applied, rows indexed) through the section logger with the request's correlation id, and a test shows a token-shaped value in a title does not reach the log, in `server/src/sections/ranking/test`. Per Constitution XI and the spec's constitution table (`ranking` has a logger namespace) (partial). Delivered: `queueHandlers` takes an optional `logs` and logs `queue.read` (view, filter count, rows, total, ms, whether a search ran; never its text) under `prdash:ranking:queue` with a request id; `catchUpSearchIndex` and the consumer take `logs` and log `search-index.rebuilt`, `.refreshed` and `.caught-up` (counts only). Silent when no logger is given; the real service passes one when T020 wires the cache adapter. Tests: `server/src/sections/ranking/test/logging.test.ts`. (#414)

- [x] T043 [US1] Bug: the 500-row re-render is over 100 ms on the CI runner (AC-F02-5.1). Profiled at a throttle that matches the runner: the row comparison built two JSON strings per row, 500 times a read, and the reply was checked against its schema by walking the schema every time. Rows now compare by value without strings (`web/src/sections/ranking/QueueCard.tsx`), and the client checks replies with a compiled check, falling back to the walk where the browser forbids compiling (`packages/shared/src/client.ts`). The perf test now starts its clock when the new data is in memory, as the budget text always said, because the test's stubbed read added about 50 ms that is not the app. (#439)

## Phase 11: Draft PRs (AC-F02-1.5, owner decision D13)

- [x] T044 [US1] Draft PRs: the Global setting `ranking.showDrafts` (off by default) in `server/src/sections/ranking/domain/weights.ts`, `draft` on the queue item and `hiddenDrafts` on the response (`packages/shared`), the cache adapter and `createQueue` dropping drafts when it is off (no view, count, search result or Next PR; the response says how many are hidden), `views.ts` keeping a listed draft out of Ready to merge and the fast path, `GET` and `POST /api/v1/queue/settings` in `server/src/sections/ranking/handlers.ts` mounted by `server/src/service-handlers.ts` and held in memory by the dev server (`server/src/bin`) (a change goes to the Activity log), a Queue panel with the one switch, the "Draft" label and the hidden-drafts line in `web/src/sections/ranking`, stories, Playwright at 390, 768 and 1440 in `e2e/ranking/drafts.spec.ts` on the real stack (`server/test/support/real-stack.ts`), and a draft marked ready joining at the next sync on both mocks. Test first. (AC-F02-1.5) (#610) **Done:** the Queue panel is registered in the shell's Settings (`web/src/shell`, `web/src/main.tsx`) and the empty-queue stub of `e2e/shell` carries `hiddenDrafts`; also `markPullRequestReadyForReview` and `convertPullRequestToDraft` in the GitHub mock (`mocks/github`), and the change is a `settings` entry in the Activity log (the service now records every Settings change there). Proven on both mocks by `server/test/drafts.test.ts`, on the real service and worker by `server/test/real-queue.test.ts`, and at 390, 768 and 1440 by `e2e/ranking/drafts.spec.ts`.

- [x] T045 [US1] Bug: the queue's list on the real cache is over budget at 500 PRs (AC-F02-5.1). Measured before the fix (500 open PRs of realistic size in a real SQLite file, through `createCacheQueuePort`, `createQueue` and the JSON body): 350 to 520 ms for every read, since each read took all 500 PRs in full. `createCacheQueuePort` in `server/src/sections/ranking/adapters/cache-queue.ts` now keeps what a PR works out to, stamped by the cache row's fetch and update times, who the user is on the source (account and groups) and the size budget, with exclusions applied before it (an excluded repo's PRs are not listed, and nothing is kept for them); a read works out only the PRs that changed, and the wait (which moves with the clock) and the default p75 afresh. After: the first read about 180 ms, a read where nothing changed about 50 ms. Proven by `server/test/queue-500.test.ts` (budgets 1500 ms first read and 150 ms unchanged, the fastest of several runs, scaled by `PRDASH_TEST_TIME_SCALE`) and `server/test/ranking-cache-queue.test.ts`. The client's 100 ms re-render stays proven by `e2e/perf`. (AC-F02-5.1) (#611)

- [x] T046 [US1] Bug: Azure DevOps PRs showed "+0 −0" because the connector wrote zero line counts (F02 plan D5a: unknown is never guessed). Step 1 of #651: `ChangedPath.additions` and `deletions` are optional in the connector contract in `packages/contracts/src/source-connector.ts` (no version bump before v0.1, owner decision D8; additive; the kit shape check in `source-connector-shapes.kit.ts` accepts an absent count), `server/src/sections/connectors/adapters/ado/pull-request.ts` leaves them out, `server/src/sections/storage/adapters/sqlite-pull-request-store.ts` keeps them unknown through the cache (a `-1` in the NOT NULL columns, absent on read), `server/src/sections/ranking` makes the queue's `size.added` and `size.deleted` `'unknown'` (a PR with any file lacking a count is unknown, never a partial sum), adds no size points and says so in the breakdown, keeps the PR out of Over size budget and the fast path (listed under the views' not-judged hint), `packages/shared/src/api.ts` carries the unknown to the client, and `web/src/sections/ranking` shows "size not known, N files" on the card and details. Proven by `server/test/drafts.test.ts` (both mocks through the real connectors), `server/test/ranking-cache-queue.test.ts`, `server/src/sections/ranking/test`, `server/src/sections/storage/test/sync-store.test.ts`, `packages/contracts/test` and the `SizeNotKnown` story. Step 2 (work the counts out from the files' contents, inside the request budget) is planned separately. (AC-F02-2.1, AC-F02-3.1) (#651)
