---
description: "Tasks for F03 Focus"
---

# Tasks: F03 Focus

**Input**: [spec.md](spec.md), [plan.md](plan.md), [data-model.md](data-model.md)

**Epic**: [#4](https://github.com/wdonaldson/side-car/issues/4). **Resumed 2026-12-17** (real PRs reached the queue, #609). Amended for unknown facts and hidden drafts (plan D14). Tasks are synced: each ends with its issue `(#N)`. The epic's existing slices stay as the slices the tasks deliver (#42, #43, #44, #45, #47, #48, #87, #88, #89, #97, #98, #99, #134) and each task names its slice. #96 (learning mode) has no task (spec question 6).

**Tests**: required. Pure logic is written test-first by section (the read model's order and exclusions, the reasons, the wake table, the ownership matcher), and every AC gets a tagged proof `@AC-F03-x.y` (Playwright against the mocks by default; `unit`, `integration` or `check` as declared in `ac-proof.json`, added by T041). Do not tag a test with an AC until the spec is merged (it is, with this PR).

**Prerequisites outside this feature**: see [plan.md, Dependencies](plan.md#dependencies-on-other-sections) (DEP-1 to DEP-13). Built: the criteria engine, catalogue and the nine `urgency` criteria (F17, in part), the Full queue's read port and scorer (F02), the event log (F01), the shell's routes, shortcut table, toast and confirm (F18), the `ui` primitives (F00). **Not built, and written as dependencies, not done here**: the pack's version 2 and one catalogue fact (F17), sync's ownership-rule cache (F01), the nav badge (F18), the expiring-credential alert (F12), the `actions` kinds (F05, F07, F15), conversations (F07), reviews in progress (F06), findings (F09, F10).

## Format: `[ID] [P?] [Story] Description (ACs, slice)`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1 layout, Critical and filters, US2 code owners, US3 mentions, US4 your PRs, US5 raised by auto-review, US6 workload controls; foundation and polish tasks have none
- Constrained fields are cited as `data-model.md` followed by `Entity.field`.

---

## Phase 1: Setup

- [ ] T001 [P] Scaffold the `focus` section: `server/src/sections/focus/` (`domain`, `app`, `adapters`, `api`, `test`, `index.ts` as the only public surface), `web/src/sections/focus/index.ts`, `e2e/focus/` with a shared `open()` helper that lands on `#tab=focus` over the dev fixture, the `prdash:focus` logger, and an empty `focus` consumer name; `sections.json` already declares the section and its dependencies, so `check:sections` and `gen:depcruise` stay green with no change. No behaviour. (no AC; new slice) (#624)

## Phase 2: Foundational (blocks every story)

- [ ] T002 [P] Contracts: `packages/contracts/src/ranking-and-focus.ts` gains, on `FocusReason`, `section` (the `focus.<id>` section whose view criteria decide membership) and an `applies` that receives the matched criteria; `packages/contracts/src/focus-state-store.ts` (new contract 1.0.0: `snooze`, `unsnooze`, `activeSnoozes`, `wake`, `hide`, `unhide`, `activeHides`, `addFollowUp`, `completeFollowUp`, `startAway`, `endAway`, `activeAway`, `markRouted`); an additive `focus` kind in `packages/contracts/src/activity.ts` with the event names in [data-model.md](data-model.md#events); extend `ranking-and-focus.kit.ts` and add the store kit. Decide 1.1.0 versus 2.0.0 with `check:contracts`, then `npm run contracts:update`. Test first with the kits over the in-memory fakes. Delivered with it: `focus-state-store` in the contracts version table, and the one-line summary of the new `focus` kind in `server/src/sections/activity/domain/activity.ts` (its exhaustive switch needs it). (spec question 1; new slice) (#624)

- [ ] T003 [P] The local-state tables: migration in `server/src/sections/storage/migrations` owned by `focus` for `snooze` (`data-model.md` `snooze.until_kind` one of the five choices, one active row per `(owner_id, pr_key)`), `hide`, `follow_up`, `away_state` (one active per owner) and `away_route`, the SQLite adapter in `server/src/sections/storage/adapters/sqlite-focus-state-store.ts`, an in-memory adapter and one store suite over both in `server/src/sections/focus/test`, with the schema text kept equal by a test as `directory` does. Append-only where the data model says; deleting a source removes its PR keys (`forgetPrs`; sync's source removal calls it when it is wired, not this task). Delivered with it: the `focus-state` repository in the unit of work, and `storage` added to `focus` in `sections.json` and `docs/architecture.md` (the SQLite suite runs from `focus/test`, as `criteria` and `directory` do). (AC-F03-6.3; new slice) (#624)

- [ ] T004 [P] Settings: `registerFocusSettings` in `server/src/sections/focus/app/settings.ts` with `focus.criticalWarnAt` (`data-model.md` `focus.criticalWarnAt`, integer 1 to 50, default 5), `focus.reviewSlotCap` (`focus.reviewSlotCap`, 1 to 20, default 5) and `focus.morningHour` (`focus.morningHour`, 0 to 23, default 9), all Global, added in `server/src/registrations.ts`; the resolver is the only reader. Test first for the bounds and the default. (AC-F03-1.3, AC-F03-6.5; new slice) (#625)

- [ ] T005 [P] The API types: `packages/shared/src/api.ts` gains `FocusCard`, `CriticalItem`, `FocusResponse`, the `why` shape, the local-state requests, `LIVE_KEY_FOCUS` and the routes in [data-model.md](data-model.md#focus-entry-derived-the-apis-shape) as TypeBox schemas validated at the edge, and the client methods in `packages/shared/src/client.ts`. A card's text fields are strings with fixed maximum lengths (`FocusCard.reasons[].detail.excerpt` at most 280 characters). Test first for the schemas, including a hostile string. Amended 2026-12-17 (plan D14): `Known<T>` for risk, replies waiting, new commits, approvals needed, conflict and the AI state (never a default of 0 or false), `leftOut` and `hiddenDrafts` on `FocusResponse`. (AC-F03-1.9; new slice) (#625)

- [ ] T006 **Nine of the ten built (2026-12-17, PO D25, for F18's sample data):** `view.focus.requested`, `raised`, `owner`, `mentioned` and the five `yours-*` are in `packs/builtin.json` (new entries only, nothing existing edited), with `server/src/sections/focus/test/builtin-criteria.test.ts`; the Full queue leaves out view criteria whose section starts with `focus.` (`server/src/sections/ranking/adapters/engine-views.ts`), and the pack counts in the tests of `server/src/sections/criteria` and `server/src/sections/ranking` move to match (counts only; no logic there changes). **Left:** `view.focus.yours-sla` (waits for DEP-1's `reviews.byOthers`), and Focus reads these as "not known yet" until a provider fills the viewer facts for its engine (`approvals.viewerApprovalStale`, `ownership.viewerOwns`, `approvals.changesRequested` have none; the queue's bridge is not registered with it). The ten Focus criteria in `packs/builtin.json` (after F17 T016, pack version 2, merges; DEP-13): the `view.focus.*` entries from [data-model.md](data-model.md#the-built-in-focus-criteria-data-added-to-packsbuiltinjson-by-t006), `view.focus.yours-sla` disabled until DEP-1's fact exists; a test in `server/src/sections/focus/test` that each validates through the F17 validator, reads only catalogued facts, carries no `ai.*` fact outside `view.focus.raised`, and that the pack's own tests stay green. Touches no folder under `server/src/sections/criteria`. (AC-F03-1.1, AC-F03-6.8; spec question 2; new slice) (#626)

- [ ] T007 The read model, test first, in `server/src/sections/focus/domain/build.ts` and `candidates.ts`: `buildFocus(candidates, matches, alerts, state, now)` returns Critical (urgency level then `byRank`), Other (PRs by others by score, then the user's own), the tile counts over Other only, `count` as Critical plus Other and `warn` above `focus.criticalWarnAt`; a PR in Critical is not in Other; a snoozed PR is out of Other and not out of Critical; a hidden subject is out of Critical for an hour and stays in Other with `hiddenUntil` when it has a reason (spec question 4); an away-held request is out of everything and out of the counts. Table tests for each rule and a property test that no entry lacks a reason or an urgency match and that Critical and Other are disjoint. Amended 2026-12-17 (plan D14, FR-021, FR-022): `candidates.ts` drops every draft while the queue's "Show draft PRs" setting is off (the user's own too), `buildFocus` returns `leftOut` (PRs a reason could not match for an unknown fact, with the cause) and `hiddenDrafts`; tests with a draft in every position (Critical, each reason, Your PRs, counts) and an unknown fact in every reason. (AC-F03-1.1, AC-F03-1.2, AC-F03-1.4, AC-F03-1.9; #42) (#627)

- [ ] T008 The reasons in `server/src/sections/focus/domain/reasons/` (`requested.ts`, `raised.ts`, `owner.ts`, `mentioned.ts`, `yours.ts`), each a `FocusReason` registered in `server/src/registrations.ts`: its order, icon, tag, `section`, and a pure `card(match, snapshot)` building the block in [data-model.md](data-model.md#focus-entry-derived-the-apis-shape) and the actions it offers (an action whose kind or composer does not exist is returned `disabled` with its reason: spec question 7). Membership comes from the engine's `evaluate('view', ...)` at the PR's repo scope; no reason decides membership itself. Test first per reason over fixture snapshots; a test that no module imports `actions`, `connectors` or `agent-runner` and none reads an `ai.*` fact to hide, snooze or hold. Amended 2026-12-17 (plan D14, FR-021): a card block writes "not known" with its cause where the queue marks a fact unknown, never a zero or a good state; one test per reason with the fact unknown. (AC-F03-6.1, AC-F03-6.8, AC-F03-6.9; #42) (#627)

- [ ] T009 The service, the consumer and the routes: `server/src/sections/focus/app/service.ts` (builds the projection over `QueueReadPort`, the engine and the state), `consumer.ts` (re-derives on the events in [data-model.md](data-model.md#events), publishes `LIVE_KEY_FOCUS`), `api/handlers.ts` (`GET /api/v1/focus`, `/focus/count`, `/focus/why`), the local-state writes in `service.ts` (every snooze, unsnooze, hide, unhide, away start and end, route and follow-up writes one `focus` Activity entry that names the choice and never PR text, and a snooze also writes History's `snoozed` interaction: FR-017), composed by `serviceCompose` in `server/src/service-handlers.ts` (mounted by `server/src/sections/service/process.ts`) and by `server/src/bin/dev-sources.ts` for the dev and e2e server, plus `adapters/fixture-facts.ts` (the dev and e2e `FactProvider` declaring only catalogue ids for mentions, ownership, threads, findings and SLA on the fixture PRs, with a parity test and registered only in the dev composition). `server/test/focus-api.test.ts`. A read makes no write call. Amended 2026-12-17 (plan D14): candidates come from the real `QueueReadPort` (#609); the fixture provider is registered in the dev server and e2e only, and a test fails if the installed composition registers it. (AC-F03-1.1, AC-F03-1.9; #42) (#628)

- [ ] T010 The screen is mounted: `web/src/sections/focus/FocusScreen.tsx` registered as `focusScreen` (`tab: 'focus'`, `label: 'Focus'`, `layout: 'page'`, keys from T017) and handed to the shell in `web/src/main.tsx`, replacing the empty placeholder; loading, error and the empty states (nothing connected, and nothing needs you, each naming its cause and a way out: Open Settings, Full queue); the shell's sync notice above it; stories for each state. (AC-F03-1.1; #42) (#629)

**Checkpoint**: the contracts, tables, keys, types, criteria and read model exist; the route answers over the fixture; the screen mounts.

---

## Phase 3: User Story 1 - Layout, Critical and filters (P1)

**Goal**: land on Focus, see Critical first and then the five reasons, filter, hide, read why, drive it by keyboard.

**Independent test**: open `#tab=focus` on the fixture; read Critical and Other; press `2` twice; hide a Critical row; compare the count with the nav; `j`, `k`, `enter`.

- [ ] T011 [US1] The reason tiles in `web/src/sections/focus/ReasonTiles.tsx`: five large blocks with their counts (Other only), click or `1` to `5` filters, a second click or "Show all" clears, `ff` in the address, pinned while the list scrolls (a slim row once scrolled), a scrollable chip row at 390 px with 44 px targets; a reason the filter implies is not repeated on the cards. Stories for each state. (AC-F03-1.4, AC-F03-1.5, AC-F03-6.9; #42) (#42)

- [ ] T012 [US1] **(M2, with #47)** The Critical section in `web/src/sections/focus/Critical.tsx` and `CriticalRow.tsx`: one compact row per item (reasons as red chips with text, platform, repo, number and age; one primary action: Review now, Open or Renew PAT; Open in source ↗ in a new tab; "1h" with a clock icon, the accessible name and tooltip "Hide for 1 hour"), every item shown, static (no rotation or animation, nothing hidden behind a fold or a cap), the warning and link to Settings → Focus and urgency above `focus.criticalWarnAt` items (`data-model.md` `focus.criticalWarnAt`), rows wrap at 390 px (UX-22). Stories for each state. (AC-F03-1.2, AC-F03-1.3, AC-F03-1.6; #47, #134) Open in source goes through the shared `<OpenInPlatform>` with the PR address from the one URL builder (F05 T016), never a hand-built `<a>`; the Critical row is registered as the surface `focus-critical-row` in `scripts/open-in-surfaces.json` (the `focus-card` entry is T015's) and proved by an e2e that its link has the source's address and opens in a new tab with no opener (AC-F05-3.1, F05 decision D4; `npm run check:open-in` fails the PR otherwise). (#47)

- [ ] T013 [US1] **(M2, with #47)** Urgency, hide and system alerts: `server/src/sections/focus/domain/urgency.ts` evaluates the enabled `urgency` criteria at each PR's repo scope with its params and adds the alerts of every registered `SystemAlertSource` (a double now, F12's `expiringCredentials` when it ships: DEP-4); `domain/hide.ts` and the hide routes (`data-model.md` `hide.until_at`: created plus one hour, one active per subject, Unhide); the criterion's level is the strongest it meets. Test first: a table over the nine criteria and the alert where a fixture PR starts and stops meeting each, a hidden item returning after the hour only if still urgent (fixed clock), the unknown-fact case. (AC-F03-1.6, AC-F03-1.7, AC-F03-1.8, AC-F03-6.8; #47) (#47)

- [ ] T014 [US1] "Review requested of you" end to end: the `requested` card block (who requested, when, via a team or group), Review and Open in source, "it is their turn" from `view.focus.requested`; over both mocks (a requested team on GitHub, a required group on Azure DevOps). (AC-F03-1.1; #87) (#87)

- [ ] T015 [US1] The card in `web/src/sections/focus/FocusCard.tsx` and its AI state: reasons as icons and tags with a tooltip, a tap popover on touch and an accessible name each, the AI state as exactly one of the six values (never "clean"), Review (opens `#review=<pr>`), Open in source ↗, Snooze and Not me triggers (disabled with the reason until T034 and T035), no Approve anywhere; a click selects the card and the selection rides in the address as `sel` (UX-10); the text-only rendering and truncation of untrusted text. Stories for each reason and state. (AC-F03-6.1, AC-F03-6.9; #42, #134) The card's Open in source is the shared `<OpenInPlatform>` with the address from the one URL builder (F05 T016): its `pending` entry for the surface `focus-card` in `scripts/open-in-surfaces.json` is replaced by `file` and `via: component`, with an e2e proof that the link has the source's address, opens in a new tab with no opener, and is absent for an unsafe address (AC-F05-3.1, F05 decision D4; `npm run check:open-in` fails the PR otherwise). (#42)

- [ ] T016 [US1] "Why is this here?": `server/src/sections/focus/domain/explain.ts` and `GET /api/v1/focus/why` build, from the engine's `explain`, every reason with its matched criteria and their traces, every urgency criterion met, the top three signals from `rescore`'s factors and the scope each setting came from; `web/src/sections/focus/WhyPopover.tsx` opens it from the score and the reason icons on hover, focus and tap, with the link to the settings scope. Unit tests with JSON fixtures for a PR with every reason. (AC-F03-6.2; #88) (#88)

- [ ] T017 [US1] The keyboard: register `j`, `k`, `enter`, `s`, `d`, `esc` and `1` to `5` in the shortcut table through `ScreenRegistration.keys` (`web/src/sections/focus/focus-keys.ts`), one ring over the Critical rows and the cards using `ui`'s `card-nav`, `s` and `d` open the `Menu`s (disabled with the reason until T034 and T035), no key acts while a button, link or field has focus, the footer shows the keys that apply to the selection, and the selection is restored on Back. (AC-F03-6.7, AC-F03-1.5; #89) (#89)

- [ ] T018 [US1] The count: `GET /api/v1/focus/count` and `LIVE_KEY_FOCUS` serve one number, Critical plus Other, equal to the page's; the nav badge is F18's (DEP-3), so this task is **blocked by** that for the nav half and proves the route and the page now. (AC-F03-1.9; #42) (#42)

- [ ] T019 [US1] **(M2, with #47)** Settings → Focus and urgency: `web/src/sections/focus/SettingsPanel.tsx` registered through `settingsPanels` at `#tab=settings&scope=global&stab=focus`: the nine urgency criteria and the credential alert with an on/off switch and typed threshold fields at the scope in the address (a project overrides `enabled` and `params` only), the current count each puts in Critical and the total, the three `focus.*` keys, and a link to F17's editor (`crit=<id>`). The write controls are **blocked by** F17's override API (DEP-12); the list, counts and links are not. Stories for each state. (AC-F03-1.3, AC-F03-6.8; #47) (#47)

- [ ] T020 [US1] **(`critical.spec.ts` and `settings.spec.ts` are M2, with #47; the rest is M1)** `e2e/focus/focus.spec.ts`, `critical.spec.ts`, `tiles.spec.ts`, `keys.spec.ts`, `why.spec.ts`, `settings.spec.ts` at 390, 768 and 1440, tagged `@AC-F03-1.1` to `@AC-F03-1.9`, `@AC-F03-6.1`, `@AC-F03-6.2`, `@AC-F03-6.7`, `@AC-F03-6.8` and `@AC-F03-6.9`: Critical first, sorted and complete, the warning, the tiles and `1` to `5`, hide and Unhide, no Approve anywhere, the popover, the keys with Critical in the ring, Back restoring the filter and selection (`@AC-F18-1.1`), axe in both themes, no sideways scroll, 44 px targets; screenshots of each. (AC-F03-1.1 to 1.9, AC-F03-6.1, AC-F03-6.2, AC-F03-6.7, AC-F03-6.8, AC-F03-6.9) (#630)

## Phase 4: User Story 2 - Code owners (P1, M2)

**Goal**: every PR touching paths the user owns appears, with the rule that made it theirs, on both platforms.

**Independent test**: a fixture PR under overlapping CODEOWNERS rules and an Azure DevOps PR under a required-reviewer path policy.

- [x] T021 [P] [US2] **(M2)** The ownership matcher in `server/src/sections/facts/domain/ownership.ts`: `matchOwnership(rules, changedPaths, me)` over the neutral `OwnershipRule[]`; the last matching `codeowners` rule per file wins, gitignore-style patterns by the section's own linear-time matcher (no regular expressions: the file is repository-supplied), owners as users, `@org/team` and emails, `path-policy` rules by path filter and `required`; returns the owned files with `{ path, rule, pattern, via }`. Test first with tables: overlapping and nested rules, a rule with no owners, a directory pattern, a team the user belongs to, a group, a hostile pattern that must finish quickly. (AC-F03-2.1, AC-F03-2.2; #43) (#43)

- [ ] T022 [US2] **(M2)** The ownership provider: `server/src/sections/facts/app/ownership-provider.ts` fills `ownership.viewerOwns` and `ownership.ownedFiles` for a PR from cached rules and the cached changed paths, registered in `server/src/registrations.ts`; `adapters/ownership-rules.ts` reads the rules through sync's public surface (DEP-2: **blocked by** it for live data) and, for tests, from the mocks' CODEOWNERS and branch-policy scenarios (added to `mocks/github` and `mocks/ado`); a team the credential cannot read makes the fact `unknown` and marks the reason degraded; a repo with no cached rules is `unknown`, never "not owner". Integration test over both mocks. (AC-F03-2.1, AC-F03-2.2; #43) (#43)

- [ ] T023 [US2] **(M2)** The `owner` card block and its tag: the matched rule, the path pattern, "via" the team or group and the number of owned files, the `codeowner` tag with a tooltip, the degraded note. (AC-F03-2.3; #43) (#43)

- [ ] T024 [US2] **(M2)** `e2e/focus/owner.spec.ts` at three widths, tagged `@AC-F03-2.3`, over both mocks; the matcher's unit tests are tagged `@AC-F03-2.1` and `@AC-F03-2.2` and the integration over both mocks in `server/test/focus-ownership.test.ts`; screenshots. (AC-F03-2.1, AC-F03-2.2, AC-F03-2.3) (#630)

## Phase 5: User Story 3 - Mentions (P1, M2)

**Goal**: see an unanswered mention and answer it from the card.

**Independent test**: a fixture PR with an unanswered mention of the user; read the card; reply; the reason clears.

- [ ] T025 [US3] **(M2)** The `mentioned` card block: an excerpt of the comment (`data-model.md` `reasons[].detail.excerpt`, at most 280 characters, text only), its author, age and location (file and line, or "PR comment"), read from the conversations port (DEP-6; the fixture provider until F07); a mention of a team the user is in is marked "team"; an unreadable team is degraded, not hidden. (AC-F03-3.1; #44) (#44)

- [ ] T026 [US3] **(M2)** Reply inline from the card: the composer is F07's; the card opens it (multi-line, resizable, keeps unsent text per place through `useDraft`, sends with `⌘↵`), the send mints a click-bound action id and calls `actions` `reply` on the right thread, and on success the card refetches and the reason is gone. **Blocked by** F05 (`reply` in `actions`) and F07 (the composer); until then Reply is disabled with its reason. Integration test over both mocks' request logs. (AC-F03-3.2; #44) (#44)

- [ ] T027 [US3] **(M2)** `e2e/focus/mentions.spec.ts` at three widths over both mocks, tagged `@AC-F03-3.1` and, when T026 lands, `@AC-F03-3.2`; screenshots. (AC-F03-3.1, AC-F03-3.2) (#630)

## Phase 6: User Story 4 - Your PRs (P1)

**Goal**: an author sees what each of their PRs needs, and Merge only where the platform allows it.

**Independent test**: the user's PRs on both platforms with each need; read the pills; read the merge control.

- [ ] T028 [US4] The `yours` card block and the "Your PRs" section after the PRs of others: one pill per matched need criterion (its label), up to two waiting comments as text (`reasons[].detail.excerpt`, at most 280 characters), the "past SLA, no review" need disabled until DEP-1; the section is a title and a count. (AC-F03-4.1; #45) (#45)

- [ ] T029 [US4] The actions: Reply to threads, Merge or Complete when `readiness.mergeable` says the platform allows it, otherwise Auto-merge or Auto-complete (the platform's word), Re-run failed checks (Actions checks on GitHub, the build policy on Azure DevOps), Nudge reviewers (eligibility is F15's): each confirms through `ConfirmDialog` with what happens and who sees it, and calls `actions` with a click-bound id. **Blocked by** F05 (`merge`, `auto-merge`, `rerun-checks`) and F15 (`nudge`); disabled with the reason until then. Integration test over both mocks. (AC-F03-4.2; #45) (#45)

- [ ] T030 [US4] `e2e/focus/yours.spec.ts` at three widths over both mocks, tagged `@AC-F03-4.1` and, when T029 lands, `@AC-F03-4.2`; screenshots. (AC-F03-4.1, AC-F03-4.2) (#630)

## Phase 7: User Story 5 - Raised by auto-review (P1, Phase 2)

**Goal**: PRs the user's auto-review raised, with the top finding labelled as a suggestion.

**Independent test**: a fixture PR whose latest run is marked raised under its scope's threshold.

- [ ] T031 [US5] **(Phase 2)** The `raised` card block: the top finding by severity from the findings port (DEP-8; the fixture provider until F09 and F10) labelled "AI suggestion, may be wrong", with file:line, the model, its age and "+N more", the action "Review with findings" (opens the review at the findings), the AI state; the finding text is an excerpt shown as text; a test that AI never removes or lowers: a raised run adds a reason and nothing else. (AC-F03-5.1; #48) (#48)

- [ ] T032 [US5] **(Phase 2)** `e2e/focus/raised.spec.ts` at three widths, tagged `@AC-F03-5.1`; unit tests for the clamp tagged the same; screenshots. (AC-F03-5.1) (#630)

## Phase 8: User Story 6 - Workload controls (P2)

**Goal**: snooze until something happens, hand off, keep load under a cap, go away safely.

**Independent test**: snooze until the author pushes and push on the mock; hand off and read the confirmation; reach the cap; go away and send a request.

- [ ] T033 [US6] Snooze: `server/src/sections/focus/domain/snooze.ts` (`wakes(snooze, events, now)` as in plan D6), the wake in the consumer (it sets `woke_at`, appends `snooze.woke`, writes the Activity entry and History's `snoozed` interaction), and the routes; `data-model.md` `snooze.until_kind` (the five choices), `snooze.wake_at` (4 hours; the next business day at `focus.morningHour` for "tomorrow" and for the checks fallback, which the row says), `snooze.since_seq`; bot and service accounts never wake a snooze; a merged or closed PR ends the row. Test first: the wake table for every kind and event, the app-closed catch-up, the checks-never-ran fallback, and that no `ai.*` fact is read. Integration over the mocks' events. (AC-F03-6.3; #97) (#97)

- [ ] T034 [US6] The Snooze menu and Undo: `web/src/sections/focus/SnoozeMenu.tsx` on `ui`'s `Menu` (arrow keys, outside click and `esc` close, flips to stay on screen) with the five choices, `s` opens it, the confirmation toast with Undo for 6 seconds through `useToast` (Undo sets `woke_reason = undo`), and the card returns when the wake happens. Stories for each state. (AC-F03-6.3; #97, #134) (#97)

- [ ] T035 [US6] Not me: `web/src/sections/focus/NotMeMenu.tsx` (hand off to the lowest-load teammate of the owning team from the directory, decline "not my area", ask someone to pair, remind me); each one that changes the PR opens `ConfirmDialog` naming what is posted and who sees it (and, for Azure DevOps policy reviewers or a GitHub team request, that the request stays), then calls `actions` (`reviewers`, `comment`); "remind me" is local (T038). **Blocked by** F05 for the writes; the menu, the teammate suggestion and the confirmation text can land first with the posting control disabled. Integration over both mocks' request logs. (AC-F03-6.4; #98) (#98)

- [ ] T036 [US6] Review slots: `server/src/sections/focus/domain/slots.ts` counts reviews in progress from the review port (DEP-7; a fixture until F06) against `focus.reviewSlotCap` (`data-model.md` `focus.reviewSlotCap`), the header chip "Reviews n/cap" with a tooltip, and at the cap a `requested` card carries the lowest-load teammate (directory load; no suggestion when teams are unreadable) with a one-click hand off through T035's confirmation; away-held requests do not count. Test first. (AC-F03-6.5; #99) (#99)

- [ ] T037 [US6] Away mode: `domain/away.ts` and the routes (`data-model.md` `away_state.until_at` after `started_at` and at most 30 days on, `away_state.backup_person_id` a directory person, changeable while away, one active per owner), the Away dialog, the banner with "I'm back", the Away list derived from `review.requested` events since `started_at`, held requests excluded from Other, the counts, the SLA and load, and a per-request "Route to <backup>?" that sends the reviewers write through `actions` on click and records `away_route` (disabled with the reason when the backup has no account on that platform). **Blocked by** F05 for Route. Integration: a request on the mock while away leaves the request log with no write. (AC-F03-6.6; #99) (#99)

- [ ] T038 [US6] Follow-ups: "Remind me" (from Not me, or added by the user) creates a `follow_up` (`data-model.md` `follow_up.note`, the user's own words, at most 200 characters, rendered as text, never logged), listed with Open and Done; no detection of promises in comments (spec question 8). Test first for the note's bound. (FR-013; #99) (#99)

- [ ] T039 [US6] `e2e/focus/snooze.spec.ts`, `notme.spec.ts`, `away.spec.ts` at three widths, tagged `@AC-F03-6.3` to `@AC-F03-6.6` (6.4's posting half and 6.6's Route when F05 lands); `server/test/focus-snooze.test.ts`, `focus-notme.test.ts`, `focus-away.test.ts`, `focus-no-write.test.ts` (the mocks' request logs hold no write from a render, a wake, a hide or an arrival: FR-015); screenshots of each menu and the banner. (AC-F03-6.3, AC-F03-6.4, AC-F03-6.5, AC-F03-6.6) (#630)

## Phase 9: Polish and convergence

- [ ] T040 [P] The F18 hand-offs: Focus (with Critical rows and a selected card) in `e2e/shell/screen-widths.spec.ts` at the six widths (`@AC-F18-3.2`, F18 T014); `e2e/focus/phone.spec.ts` at 390 px: triage by touch with the chip row, a card, Review with 44 px targets and Back returning to the same filter, selection and scroll (the Focus half of F18 T020 `@AC-F18-5.1` and T021 `@AC-F18-5.2`; F06's PR completes the review half); the Focus place's parameters (`ff`, `sel`) added to `docs/learn/README.md`'s deep-link vocabulary and the route-table spec. (AC-F03-1.5, AC-F03-6.7; F18 #127, #279, #124) (#631)

- [ ] T041 `ac-proof.json` for this feature, declaring every AC and both success measures with the proof kind that is not Playwright (`unit`, `integration`, `check`, `perf` as in [plan.md](plan.md#proof-for-every-ac)), and `npm run check:ac` green. (all ACs, SC-F03-1) (#632)

- [ ] T042 Retake the walkthrough visuals in `docs/visuals/F03-focus/` with `scripts/shoot-visuals.sh` (the eight shots in the spec; the snooze and Not me menus open, the Away banner, the Settings panel), extending `shots.tsv` and the walkthrough's deep links where a view cannot be reached. (Visuals) (#633)

- [ ] T043 [P] Performance: `npm run bench:focus` (`server/src/sections/focus/bench`: 500 candidates through `buildFocus`, the median of 20 runs, failing above a ceiling set well under the 20 ms of FR-020, run in `npm run perf`) and `e2e/perf/focus-first-open.perf.ts` (SC-F03-2: open to first actionable card, `enter` opens the review in one keystroke). (FR-020, SC-F03-2) (#634)

- [ ] T044 Docs: the walkthrough `docs/learn/review-queue.html` where behaviour changed (the "1h" control's clock icon and name, the hidden tag), a one-line amendment note in [ADR-0014](../../docs/adr/0014-criteria-engine.md) that Focus reasons' **membership** is data and their presentation stays code (spec question 1), the `focus` and `facts` rows of `docs/architecture.md` if structure moved, and `docs/features` index status. (spec question 1) (#635)

- [ ] T045 `/speckit-converge` at the end of each user story phase and at the end of the feature; gaps become tasks and `/speckit-github-sync` turns them into sub-issues; repeat until it reports Converged. (all) (#636)

---

## Dependencies and order

- Phase 2 blocks every story. Within it: T002 to T005 and T001 are independent; T006 waits for F17 T016; T007 and T008 wait for T002; T009 waits for T003, T004, T005, T007 and T008; T010 waits for T005 and T009.
- US1 (T011 to T020) is the M1 spine with T021 to T025, T028 and T040. T013 waits for T003 and T007; T014 for T008; T016 for T008; T017 for T011, T012 and T015; T018's nav half for DEP-3; T019's write controls for DEP-12.
- **Milestones moved (PO, 2026-12-17):** US2 (#43), US3 (#44) and the Immediate action bar (#47: T012, T013, T019 and the Critical and settings specs in T020) are **M2**; US5 (#48) is **Phase 2**, which replaces M3 and M5. M1 Focus is #42 (the screen), #45 (your own PRs), the "requested" reason (#87), Why (#88), the keyboard (#89) and #134's menus. The built-in criteria and the fact bridge stay M1 because the screen needs them. T021 is built and stays as it is.
- US2: T021 is independent (a pure function) and can start with T001; T022's live data waits for DEP-2.
- US3 (M2) and US4: the read side T028 is M1, the mention card T025 is M2; T026 and T029 wait for F05, F07 and F15 and carry the posting proofs.
- US5 (Phase 2) waits for F09 and F10's findings (DEP-8); US6's snooze (T033, T034) is M2 and needs only the event log; Not me (T035) waits for F05 for its writes; T036, T037 and T038 are M4 and wait for F06 and F05 only for real data and Route.
- T040 waits for T010 and T017; T041 for the tests; T042 for the screen; T045 last.

## Slices to tasks

| Issue | Slice | Tasks | ACs |
|---|---|---|---|
| #42 | Focus screen: tiles, cards, snooze | T007 to T011, T015, T018 | AC-F03-1.1, 1.4, 1.5, 1.9, 6.1, 6.9 |
| #87 | Review requested of you | T014 | AC-F03-1.1 |
| #43 (M2) | Code owner and required-reviewer detection | T021 to T024 | AC-F03-2.1 to 2.3 |
| #44 (M2) | Mentions with reply | T025 to T027 | AC-F03-3.1, 3.2 |
| #45 | Your own PRs | T028 to T030 | AC-F03-4.1, 4.2 |
| #47 (M2) | Immediate action required bar | T006, T012, T013, T019 | AC-F03-1.2, 1.3, 1.6, 1.7, 1.8, 6.8 |
| #88 | Why is this here | T016 | AC-F03-6.2 |
| #89 | Keyboard model | T017 | AC-F03-6.7, 1.5 |
| #134 | Focus polish (UX review) | T012, T015, T034 (menus, selection, Critical rows, the "1h" control's icon and name); the set-aside list and the cap are not built (question 5) | none |
| #97 | Snooze until an event | T033, T034 | AC-F03-6.3 |
| #98 | Not me | T035 | AC-F03-6.4 |
| #48 (Phase 2) | Raised by auto-review | T031, T032 | AC-F03-5.1 |
| #99 | Slots, follow-ups, away | T036 to T038 | AC-F03-6.5, 6.6 |
| #96 | Learning mode | none (question 6) | none |
| new | Foundation: scaffold, contracts, tables, settings, API types, the ten criteria, the read model, the reasons, the service | T001 to T010 | AC-F03-1.1, 1.9, 6.1, 6.3, 6.8 |
| new | Proofs, F18 hand-offs, visuals, perf, docs, converge | T020, T024, T027, T030, T032, T039 to T045 | all |

Synced 2026-12-17: new sub-issues #624 (T001 to T003), #625 (T004, T005), #626 (T006), #627 (T007, T008), #628 (T009), #629 (T010), #630 (the story proofs T020, T024, T027, T030, T032, T039), #631 (T040), #632 (T041), #633 (T042), #634 (T043), #635 (T044), #636 (T045); every other task ends with the existing slice it delivers.

## Paused (ended 2026-12-17)

**State (2026-12-17).** The spec and plan gates are approved (PO review on PR #572, all eleven questions answered as the defaults, recorded in [spec.md](spec.md#open-questions-new-none-changes-an-ac-id-or-wording)). The owner has paused Focus until real PRs show in the queue, so nothing below has started: **no code exists, the tasks are not synced** (no `/speckit-github-sync` has run, the epic's sub-issues are still the old slices #42 to #99 and #134), and the board status is unchanged.

**What must land first** (the plan's [dependency list](plan.md#dependencies-on-other-sections)):

- **Real PRs in the queue**: F01's read path and F02's queue over live data, so Focus is built against what users will see and the dev fixture provider (T009) stays a stand-in. This is the owner's gate.
- **F17**: pack version 2 (T016), the engine's `view` and `urgency` evaluation consumed by the queue (T015), and the new catalogue fact `reviews.byOthers` (DEP-1, ruled: the F17 agent adds it). T006 starts only after T016 merges.
- **F01 sync**: cached ownership rules per repo (DEP-2); only T022's live data waits for it.
- **F18**: the nav `badge` on `ScreenRegistration` (DEP-3); only T018's nav half waits.
- **F12**: `expiringCredentials` as a `SystemAlertSource` (DEP-4, T020 there); a test double covers AC-F03-1.8 until then.
- **F05, F07, F15**: the `actions` kinds and the composer (DEP-5, DEP-6); the posting controls ship disabled with their reason until then, and AC-F03-3.2, 4.2 and 6.4 stay unproven until they land (ruling 7).
- **F06, F09, F10**: the review read port and the findings port (DEP-7, DEP-8); fixtures until then.

**First steps on resuming**

1. `git fetch origin && git merge origin/main`; re-read the epic (`/speckit-github-pull 4` re-pulls if it changed: diff `github/epic.md`) and the F17 and F18 task lists for anything that moved. Check the DEP rows above against `main`.
2. Run `/speckit-github-sync` for this feature: link T001 to T045 to the existing slices (#42, #43, #44, #45, #47, #48, #87, #88, #89, #97, #98, #99, #134), create the proposed new sub-issues (T001 to T010 under #42, T040 to T045), write the epic's Execution block and move the board status to In progress. #96 gets no task (ruling 6).
3. Open a draft claim PR for T001 (the scaffold), then T002 to T005 in parallel, then T007, T008, T009, T010; T006 as soon as F17 T016 is in.
4. Build the M1 spine in the plan's order: T001 to T025, T028 and T040. Every posting control is disabled with its reason; no Approve anywhere; no handled list, set-aside list, height cap or "start here" line (ruling 5).
5. Run `/speckit-converge` at the end of each story phase (T045).
