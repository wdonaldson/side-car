# Implementation Plan: F02 Full queue and ranking

**Branch**: `f02-full-queue` | **Date**: 2026-12-16 | **Spec**: [spec.md](spec.md) | **Epic**: [#3](https://github.com/wdonaldson/side-car/issues/3)

**Input**: [spec.md](spec.md), the F00 foundation as built on `main` (sections, contracts, settings registry, Activity log, mock platforms, shell primitives), the F01 plan ([specs/001-sources-and-sync](../001-sources-and-sync/plan.md), merged), ADRs [0006](../../docs/adr/0006-settings-scope-cascade.md), [0007](../../docs/adr/0007-sections-and-dependency-rule.md), [0010](../../docs/adr/0010-storage-ports-ids-and-migrations.md), [0011](../../docs/adr/0011-change-event-pipeline.md), [0017](../../docs/adr/0017-logging-correlation-and-activity.md), [0018](../../docs/adr/0018-testing-by-section-and-ac-traceability.md), [0022](../../docs/adr/0022-mock-platforms-engine-and-storybook.md).

**Status**: the PO's answers to questions 5 to 9 and 11 to 15 (PR #223) are applied; the owner accepted the proposed defaults for questions 1 to 4 and 10 (epic #3, "Owner decisions"), so no question is open. Nothing here is a sub-issue yet.

## Summary

F02 is the part of the app a reviewer lives in. It has four pieces, and **two of them are already partly built**, outside spec-kit, before this rule was set. This plan keeps what is useful, says what each piece is, and builds the rest from the task list.

1. **Ranking** (`ranking`, tier 6): a pure scorer (`score(inputs, weights) -> score + factors`), the views as data, search, and the queue read model behind `GET /api/v1/queue`. Not built, except a fixture-fed read model in the parked draft.
2. **The Full queue screen** (web): three columns (views, ranked cards, details with "Ranking and provenance"), keys, empty, loading and error states, phone to desktop. Built as a draft on fixture data (branch `f02-queue-screen`, no PR).
3. **Teams** (`directory`, tier 4): app teams seeded from platform teams and groups, edited by a lead (US6). Not built.
4. **History** (`activity`, tier 1): closed PRs the user took part in (US7). The read side on fixture data is **merged** (#210); recording interactions, leaving the queue, reopen and retention are not built.

What the queue shows comes from sections that do not exist yet (`sync` F01, `facts` F04, `conversations` F07, `metrics` F14). The plan therefore builds the screen and the scorer **against a port with a fixture adapter** first (the same way History was built), proves every AC on that data, and swaps in the real adapter when its inputs exist. The fixture adapter is for development and tests only and is never enabled in the product.

## What already exists (honest map)

| Piece | State | Where | Task |
|---|---|---|---|
| History typed API (`GET /api/v1/history`, `/history/entry`), shared schemas, `history-store` contract 1.0.0, in-memory `ClosedPrStore`, dev fixture, read model | merged (#210) | `packages/shared`, `packages/contracts`, `server/src/sections/activity/history` | T004 |
| History screen: list, filters, search, read-only detail, three layouts, stories, e2e | merged (#210), fixture data | `web/src/shell/app/HistoryScreen.tsx`, `e2e/shell/history.spec.ts` | T005 |
| Queue typed API (`QueueItem`, `QueueQuery`, `QueueResponse`, `GET /api/v1/queue`), client method | draft, not merged | branch `f02-queue-screen`: `packages/shared/src/api.ts` | T001 |
| Queue read model: views, filters, ordering, paging, counts; 50-PR fictional fixture (3 GitHub orgs, 2 Azure DevOps projects) | draft, not merged | `server/src/sections/ranking` on the branch | T002, T003 |
| Full queue screen: views column, ranked cards, details, factor breakdown, `n` `j` `k`, states | draft, not merged | `web/src/shell/app/QueueScreen.tsx` on the branch | T011 to T014 |
| `CardList` `renderAside` (a listbox may not contain links) | draft, not merged | `web/src/shell/CardList.tsx` on the branch | T011 |
| Queue e2e at 390, 768, 1440 (75 tests, Chrome) | draft, titles use `[AC-F02-x.y]` not tags | `e2e/ranking/queue.spec.ts` on the branch | T015 |
| Shell: routes (`#tab=queue&view=…`), keyboard model, `/` focuses search, `SplitView`, `CardList`, tags, states | merged (F18, #207) | `web/src/shell` | (F18) |

Nothing in the draft is merged. The first PR of F02's task list takes the draft's contract and read model as its starting point, brought up to this task list (tags, section placement, review), not copied unreviewed.

## Technical Context

**Language/Version**: TypeScript 5.x strict on Node.js 22; the existing npm workspace.

**Primary Dependencies**: none new in the web or the scorer. SQLite FTS5 for search comes with `better-sqlite3` (already used in `storage`). No ranking library.

**Storage**: SQLite through the storage ports; new tables in numbered migrations ([data-model.md](data-model.md)). `ranking` has no table for scores in v0.1 (computed on read, D2) and one derived search index.

**Testing**: Vitest per section, test-first for the pure logic (scorer, views, ordering, search ranking, team merge); contract tests for the read port; Playwright for the screen at 390, 768 and 1440 on the mocks and the fixture adapter; a perf test on the existing perf-500 harness (#203) for AC-F02-5.1; Storybook stories for every state. No live platform in CI.

**Target Platform**: as F00.

**Performance Goals**: AC-F02-5.1 (500 PRs re-render in under 100 ms); the existing `budgets.json` budgets stay green.

**Constraints**: read-only; no secret in the cache, logs or UI; PR text is hostile input; AI is advisory (raise only); both platforms.

**Scale/Scope**: about 500 open PRs across 10 to 50 repos and 5 to 20 teams per user.

## Constitution Check

*Gate before Phase 0; re-checked after Phase 1. Result: **pass**; no open questions (the owner accepted the proposed defaults for 1 to 4 and 10).*

| Principle | Status | How |
|---|---|---|
| I | Pass | the queue never approves; the `a` key respects F05's block; History shows no approve control |
| II | Pass | the scorer takes AI input only as additive points; the risk tier is an input it cannot write (type-level: the scorer returns points, not a tier); the AI state is a four-case union with no "clean" |
| III | Pass | AC ids and wording are the epic's; AC-F02-1.4 and 2.4 were added to the epic on 2026-12-16 and are the epic's own after the re-pull |
| IV | Pass | read-only; no write path in these sections; a test asserts the queue and History routes accept only GET |
| V | Pass | PR text rendered as text; `https:` check on links; nothing from a PR can set a weight |
| VI | Pass | every proof uses PRs from both platforms; neutral vocabulary in the UI |
| VII | Pass | signals as a registry, views as data, weights as settings, the queue behind a port |
| VIII | Pass | failed load keeps the last list and offers retry; empty states say what to do |
| IX | Pass | every AC has a proof below; screenshots from the running app on fixture data |
| X, XI | Pass | `ranking`, `directory`, `activity` have namespaces and suites; weight and team changes go to Activity |
| XII | Pass | shared primitives; three viewports; 44 px targets; no fixed widths |

## Project Structure

### Documentation (this feature)

```text
specs/002-full-queue-and-ranking/
  github/        snapshot of epic #3 and its sub-issues (pulled, never edited by hand)
  spec.md        the epic's ACs, constitution check, platform notes, backlog, open questions
  plan.md        this file
  data-model.md  tables, keys, settings keys, the queue API shape
  tasks.md       tasks mapped to the sub-issues and to what is already built
```

### Source code

```text
packages/shared/src/api.ts                         QueueItem, QueueQuery, QueueResponse, routes.queue (T001)
server/src/sections/ranking/                       tier 6
  domain/   score.ts (pure), signals.ts (registry), views.ts, order.ts, search.ts, settings.ts, queue.ts (selection)
  ports.ts  QueueReadPort (rows for a principal), SearchIndex
  adapters/ fixture-queue.ts (dev and e2e only), cache-queue.ts (reads facts, conversations, metrics, directory, sync), fts-index.ts
  handlers.ts   GET /api/v1/queue
  test/     unit (domain, test-first), contract (the port, both adapters), api
server/src/sections/directory/                     tier 4: teams (domain/team-merge.ts, app/teams.ts, api)
server/src/sections/activity/history/              built: read model; to build: interaction record, close and reopen, retention job
web/src/sections/ranking/                          the Full queue screen, queue stories and tests (decision 13: lives here, the shell registers it)
web/src/sections/directory/                        the teams editor (shown in Settings, under Teams)
web/src/sections/activity/                         History (moved from web/src/shell/app, T038)
e2e/ranking/  e2e/directory/  e2e/activity/        Playwright, tagged with AC ids, three viewports
server/test/                                       perf-500 queue test, cross-section integration
```

`sections.json` already declares `ranking`, `directory` and `activity` with their tiers and dependencies. Moving screens into their sections' web folders and the shell registering them (decision 13, T038, T039) may need a dependency change; that is its own PR with `check:sections`.

## Design decisions

Each is a proposal the owner can change; none contradicts an accepted ADR.

### D1. The scorer is a pure function over a registry of signals

`signals.ts` is a list of `{ id, label, weightKey, points(inputs, weight) }` with the weights Global only in v0.1 (decision 6; a per-scope cascade comes later, so the weight keys are registered with a scope that can widen). `score()` runs each, drops zero results, and returns `{ score, factors }` with `score = sum(factors.points)`. A new signal is a new entry plus a weight key. The nine signals are the epic's. Ties are broken by wait, then number, in one comparator (AC-F02-1.4); a PR whose team has no p75 is held to `ranking.defaultP75Hours`, 24 working hours (the active-hours window of AC-F00-9.5, unless F14 overrides), and the factor says so (AC-F02-2.4). Inputs are a plain object built from facts (`ScoreInputs`: wait and p75, blocking count, required-reviewer flag, replies waiting, checks, size and budget, agent-without-owner, AI state, new commits), so the scorer imports nothing. The AI signal accepts the AI state and returns points only; it has no access to the risk tier, which is how "can raise, never reduce" (AC-F02-2.3) is true by the types as well as by a test.

*Rejected*: a score table written by consumers (more state, stale weights); weights as a JSON blob (bypasses the resolver).

### D2. Score on read; materialise only if measured

For the PRs of one view, 500 times nine signals is arithmetic, so the queue computes scores when it reads. A weight change then re-ranks the next read with no rebuild (AC-F02-2.2). If the perf test for AC-F02-5.1 shows it does not fit, the fallback in [data-model.md](data-model.md) is `pr_score` and `score_factor`, rebuilt by a change-event consumer (ADR-0011) and on a weight change. The decision waits for a measurement.

### D3. Views are data; counts and rows share one predicate

`views.ts` holds `{ id, label, group, hint, predicate }`. The list is `rows.filter(predicate)`; the count is the length of the same filter over the unfiltered rows. AC-F02-3.1 holds by construction and by test. The predicates for the six My queue views, the four Attention views and the four Sources views are the table "The views" in the spec (the parked draft's definitions, task T010), with "waiting on me" as the owner decided (decision 2): I, or a team I am in, is a requested reviewer (including a re-request after a push) and I have not responded since the last push; mentions and unanswered replies go to "Replies waiting on me".

### D4. Search is a derived FTS5 index, rebuilt from the cache

The in-memory filter in the draft matches title, repo, number, author and work item across all open PRs (decision 7: not only the current view, author included; `/` focuses the top-bar search). Comment text (AC-F02-4.1) needs an index at 500 PRs with comments, so the plan proposes a derived FTS5 table `search_doc` owned through the storage port and kept by a change-event consumer; it can always be rebuilt from the cache. Query terms are all-words, case-insensitive, and escaped (no FTS syntax from user text). *Rejected*: scanning comments in memory (slow past a few thousand comments); a separate search service (not local-first).

### D5. The queue is read through a port; the fixture adapter never ships on

`QueueReadPort.list(principal)` returns the rows the scorer and views need. Two adapters: the fixture (fictional, deterministic, for `dev` and e2e, never wired in `prdash run`) and the cache adapter that reads `facts`, `conversations`, `metrics`, `directory` and `sync` through their `index.ts`. The screen and the API cannot tell them apart, which is what lets the UI and its proofs land before the data exists, and what keeps every AC provable on both platforms' fixture PRs.

#### D5a. The real adapter ships before F04, F07 and F14: what it does not know it says

The owner's decision 4 is that real PRs in the installed app's queue come first. The cache adapter (`server/src/sections/ranking/adapters/cache-queue.ts`) therefore reads what F01 already holds: the open PRs through `createVisiblePrs` (so an excluded repo stays hidden), the signed-in account and its teams or groups from sync's identity reader, and the PR's address from its source row. From the cached detail it works out the requested reviewer (the user, or a team or group they belong to), the user's own PRs, how long the PR has waited (in working hours, the active-hours window of AC-F00-9.5, counted from the user's request or the PR's opening), the size, the checks, the approvals so far, the open threads, mergeability, and the user's last response (a vote or a comment).

What it cannot know yet it marks **unknown**, never guessed, never zero, never a good state, and never scored:

- the risk tier (F04): `risk: unknown`, `riskFrom` says "not assessed yet";
- replies waiting on the user and commits since the user last reviewed (F07): `repliesWaiting` and `newCommits` are `unknown`;
- approvals needed (policy counts are not cached): `approvals.need` is `unknown`;
- whether a PR is mergeable when the platform has not said: `conflict: unknown`; checks with none reported: `checks: none`;
- the AI state: `not run` (F08);
- the team's p75 (F14): the Global default, `p75From: default` (AC-F02-2.4);
- who directs an agent PR (F04): a bot or service account is shown as an agent author with no owner known.

The scorer skips an unknown input and adds a factor row "not scored: unknown <what>" with zero points, so the breakdown says it. A view that needs an unknown fact (Replies waiting on me beyond mentions, Raised by auto-review, Low-risk fast path, Unowned agent PRs, Ready to merge when approvals needed is unknown) leaves those PRs out, and its hint says how many and why. The size budget is a setting, `ranking.sizeBudget` (Global default 400 changed lines, overridable per scope like other settings), read through the resolver for the PR's repo. History reads the real closed-PR, Activity and interaction stores, and shows its empty state when they hold nothing, never the fixture. The fixture adapter stays for `dev` and the mocks' e2e. `ranking` gains `sync` as a dependency (the cache and the identity reader), and `sections.json` and `docs/architecture.md` change together.

### D6. Keys come from one table

The footer hints, the Shortcuts sheet and the key handler read one table of `{ key, label, available(state), run }`. `a r s x g` appear disabled with the reason ("arrives with reviewing") until their features exist (the owner's decision 4). `a` stays ignored while Approve is blocked. The `n` key and `j k` exist in the draft; the rest of the table is built here.

### D7. The right column in M1 is the details, not the actions

Until F05, the right column shows the PR's details (merge readiness, AI review, waiting against p75) and "Ranking and provenance", with a line saying review and actions arrive with the review screen (what the draft does; the owner's decision 3). When F05 lands, the actions slot is added above the details; the details stay.

### D8. A listbox may not hold links: the row's open-in-source link sits beside the card

axe fails a `listbox` option that contains a link (`nested-interactive`), and a listbox that holds non-option children (`aria-required-children`). The draft solves it with `CardList.renderAside`: the ↗ link is rendered beside the option, hidden from assistive technology with no tab stop (a pointer and touch shortcut), and the details pane has the same link as the accessible one. AC-F02-1.3 (the ↗ in the row) and WCAG both hold. *Rejected*: a link inside the option (fails axe); making every row a link (loses the selection model).

### D9. Teams are a layer over F01's directory, never a copy of the platform

The editor is in Settings, under Teams; the app is single-user and local, so anyone using it can edit (no lead role), and the p75 belongs to the app team (decision 9). Seeded rows (from platform teams and groups) and manual rows are distinguished by `origin`; a sync updates seeded rows only, and a platform change that disagrees with a manual one becomes a `team_conflict` for the lead (AC-F02-6.3). A manual removal of a seeded member is kept as `removed`, so the next sync does not re-add them. Team membership feeds the "my teams" view, the team's p75 (from `metrics`) and F17's ownership facts. Every edit is an Activity entry (AC-F02-6.2).

### D10. History: record by interaction, close once, reopen returns, prune by setting

A PR enters History only if the user has a `pr_interaction` row (AC-F02-7.1); the interaction record is derived from the Activity log plus local review state, per the #192 note. When sync sees the PR close, `closed_pr` is written once with the final state fetched once; the user's comments, votes and AI findings are frozen into its snapshot (AC-F02-7.2). Reopen removes the row and returns the PR to the queue (AC-F02-7.3). `history.retentionDays` (Global, default 180, decision 11) is pruned by a recurring job that writes one Activity entry per run. The date filter offers presets and a custom from and to range (decision 15, T037). Nothing polls a closed PR. The merged read side already honours all of this against the in-memory store.

### D11. Performance is a test on the perf-500 harness

AC-F02-5.1 is measured by rendering the queue with 500 rows in the existing perf harness (#203) with a CPU throttle standing in for a 2020-era laptop, asserting under 100 ms for a re-render after new data. If it fails: memoised rows first, windowing second, a materialised score third (D2). Keyboard focus and selection must survive a re-render.

**Measured (T019).** `e2e/perf/queue-screen.perf.ts`, tagged `@AC-F02-5.1` and declared in `ac-proof.json`, runs in `npm run perf` (the `perf budgets` CI job, on push to main and on `approved-for-ci`; budget `queue-screen`, limit 100 ms), not in the normal e2e run, so a wall-clock timing on a shared runner cannot block a PR. It loads the real Full queue screen against a stubbed `GET /api/v1/queue` that answers with 500 fictional PRs and changes a few of them on every read (as after a sync). Chrome's CPU throttle (`Emulation.setCPUThrottlingRate`, 4x) stands in for the 2020-era laptop. With focus resting on a card, a change of address makes the screen read again; the clock runs from the change to the first frame after the new rows are in the DOM. The median of 10 reads must be under 100 ms; the p95 and max are printed. Result on the author's laptop: 136 to 156 ms with every row re-rendering; about 67 ms with memoised rows (`QueueCard` and the open link compare by value, so only the rows that changed render again). Windowing and a materialised score were not needed. The normal e2e run keeps a non-timing smoke check that 500 rows render and the keyboard works on them (`e2e/ranking/queue.spec.ts`); focus survival is proved in the CardList test.

### D13. Draft PRs are hidden by default behind one Global setting (AC-F02-1.5)

The cache already carries `draft` on both platforms (GitHub `draft`, Azure DevOps `isDraft`). The queue item gains `draft`, and the response gains `hiddenDrafts`. The setting is `ranking.showDrafts` (boolean, Global, default off), registered through the settings registry and read through the resolver with the other ranking settings. `createQueue` drops drafts before anything else when it is off, so no view, count, `all`, search result or Next PR can include one, and reports how many it dropped. When it is on, drafts are listed with a "Draft" label and `views.ts` keeps them out of Ready to merge and the fast path. A draft marked ready is an ordinary cache update, so it joins at the next sync with no special case; it is proven on both mocks by flipping the draft flag in the mock and syncing again. The wait of a PR that left draft is counted from the user's review request or the PR's opening (neither platform's record says when it became ready: the spec says so). The switch lives in a small Queue panel in Settings (`web/src/sections/ranking`), beside Sources and Identity, over `GET` and `POST /api/v1/queue/settings`; a change is a `settings` entry in the Activity log. The panel holds this one switch.

### D12. Where the screens live

Decision 13 (PO): each screen lives in its section's web folder (`web/src/sections/ranking`, `…/activity`, `…/directory`) and the shell registers it, because `check:sections` and the dependency rule are about sections, and a screen in the shell can import nothing from its section. Two tasks carry it: T039 gives the shell a registration seam (a table of `{ tab, label, component, keys }` that sections export and `main.tsx` passes to `<Shell screens>`, instead of `Screens.tsx` naming them; built in `packages/shared/src/screens.ts`) and T038 moves History from `web/src/shell/app/` onto it. The queue is built in `web/src/sections/ranking` from the start (T011).

## Phases and order

```text
done      T004-T005   History read side and screen (merged)
Phase 0   Seam            T039              the shell registers sections' screens (before T011 and T038)
Phase 1   Contract        T001-T003         queue API, read model, fixture adapter (from the draft)
Phase 2   US2 scorer      T006-T009         score, signals, weights, AI raise-only, ties, default p75
Phase 3   US1 + US3       T010-T015         views, screen, rows, details, keys, proofs           (on fixture data)
Phase 4   US4 + US5       T016-T019         search index, `/`, key table, perf test
Phase 5   Real data       T020-T022         cache adapter, p75, "waiting on me" predicates       (needs F01, F04, F07, F14)
Phase 6   US7 History     T023-T027, T038   interactions, SQLite store, close and reopen, retention, retag, move History to its section
Phase 7   US6 Teams       T028-T032         the editor is in Settings, Teams (needs F01 directory and F11)
Phase 8   Polish          T033-T036         proofs declared, visuals, docs, converge
Converge  T037              History's date range (decision 15)
```

Smallest useful release inside F02 (the M1 spine): T001 to T003, T006 to T009, T010 to T015, T020 to T022. That gives the ranked queue and its explanation on real data. Search, the key table, History's real half and Teams follow, and US6 can run in parallel with everything after Phase 1 once F01's directory exists.

## Proof for every AC

`ac-proof.json` for this feature is added by T033, when the tests exist (`check:ac` fails a declaration that points at nothing). Planned proofs, by kind:

| AC | Proof | Where |
|---|---|---|
| 1.1 | e2e (50 PRs, 3 GitHub orgs, 2 Azure DevOps projects: Waiting on me is exactly the waiting PRs, score descending) and unit (ordering) | `e2e/ranking/queue.spec.ts`; `ranking/test/order.test.ts` |
| 1.4 | unit (equal scores: longer wait first, then lower number; stable across renders, property test) and e2e | `ranking/test/order.test.ts`; `e2e/ranking/queue.spec.ts` |
| 1.2 | e2e (`n` from every view selects the top of Waiting on me and shows its column) | `e2e/ranking/queue.spec.ts` |
| 1.3 | e2e (each cell of a row, both platforms, an agent PR with and without an owner) | `e2e/ranking/queue.spec.ts` |
| 2.1 | unit (points sum to the score, property test) and e2e (the breakdown on screen sums) | `ranking/test/score.test.ts`; `e2e/ranking/queue.spec.ts` |
| 2.2 | integration (change a weight through the resolver, the order and breakdown change) and e2e | `ranking/test/weights.test.ts`; `e2e/ranking/weights.spec.ts` |
| 2.3 | unit (AI findings add points and the tier is unchanged, for every AI state) | `ranking/test/ai-raise.test.ts` |
| 2.4 | unit (a team with no p75 and a PR in no team use 24 working hours from the setting; the factor says so) and e2e (the breakdown says so) | `ranking/test/default-p75.test.ts`; `e2e/ranking/queue.spec.ts` |
| 3.1 | e2e (every view: count equals rows) and unit | `e2e/ranking/queue.spec.ts`; `ranking/test/views.test.ts` |
| 3.2 | e2e (Past p75 lists wait and threshold) | `e2e/ranking/queue.spec.ts` |
| 4.1 | unit (index) and e2e (`/` focuses the top-bar search; type; matches by title, repo, number, author, work item, comment, across all views) | `ranking/test/search.test.ts`; `e2e/ranking/search.spec.ts` |
| 4.2 | e2e (each key; `a` ignored while blocked) and unit (key table) | `e2e/ranking/keys.spec.ts`; `web/src/sections/ranking/keys.test.ts` |
| 5.1 | perf test on the perf-500 harness | `server/test/queue-perf.test.ts` or `e2e/ranking/perf.spec.ts` |
| 6.1 to 6.3 | integration (seed from both mocks, manual edits survive a sync, conflicts shown) and e2e at three viewports | `directory/test/teams.test.ts`; `e2e/directory/teams.spec.ts` |
| 7.1 | integration (interaction then close: appears; no interaction: never) | `activity/test/history-record.test.ts` |
| 7.2 | e2e (list, filters including presets and a from and to range, search, read-only detail) | `e2e/activity/history.spec.ts` (today `e2e/shell/history.spec.ts`) |
| 7.3 | integration (reopen returns; retention prunes; no polling: the mock request log shows one final-state fetch) | `activity/test/history-lifecycle.test.ts` |
| 7.4 | e2e at 390, 768, 1440, both platforms | `e2e/activity/history.spec.ts` |
| SC-F02-1 | pilot measurement (not CI) | pilot |

Existing tests title their AC as `[AC-F02-x.y]` because this spec was not merged. T015 and T027 retag them `@AC-F02-x.y` once it is.

## Risks

| Risk | Mitigation |
|---|---|
| The draft was written before this plan and may not match the owner's answers (the view predicates, the right column, the keys) | none of it merges unreviewed; tasks name what to re-check; the owner's decisions 2 to 4 are applied in T010, T013 and T018 |
| The inputs (facts, conversations, metrics) do not exist yet, so "waiting on me" cannot be real | the port and fixture adapter prove every AC on fixture data first; the cache adapter is its own task behind F01, F04, F07, F14 |
| Default weights are guesses (the epic says tune from pilot data) | weights are settings; the breakdown makes any bad weight visible; the owner decided (1) to start from the prototype's numbers on an unbounded scale |
| Search over comment text grows with the cache | FTS5 index, rebuildable, bounded by the cache's own retention |
| History interactions mostly arrive with M2 features, so History holds only what M1 records in v0.1 | the owner decided (10) that History ships with what M1 records; the recording port exists from T023 so each later feature only has to call it |
| A screen in the shell cannot import its section | decision 13 and D12 (T039 gives the shell a registration seam first) |
| Teams overlap F01 US6, F14 and F17 | D9 keeps F02's layer thin; the editor is in Settings, Teams, and the p75 belongs to the app team (decision 9) |

## Complexity Tracking

| Item | Why | Simpler alternative rejected because |
|---|---|---|
| Registry of signals (D1) | a new signal is an entry, not a rewrite, and each is testable alone | one big function is untestable per signal and hides the breakdown |
| A derived FTS5 index (D4) | comment search at scale | scanning comments in memory does not scale |
| `renderAside` on `CardList` (D8) | accessible rows that still show ↗ | a link inside an option fails axe |
| `origin` and `removed` on team rows (D9) | manual edits must survive syncs | overwriting on sync loses the lead's work |
