# Implementation Plan: F03 Focus

**Branch**: `f03-focus` | **Date**: 2026-12-17 | **Spec**: [spec.md](spec.md) | **Epic**: [#4](https://github.com/wdonaldson/side-car/issues/4)

**Input**: [spec.md](spec.md), the F00 foundation, F01, F02 and F17 as built on `main`, F18 as specified, [ADR-0014](../../docs/adr/0014-criteria-engine.md), [ADR-0012](../../docs/adr/0012-api-and-click-only-write-path.md), [ADR-0011](../../docs/adr/0011-change-event-pipeline.md), [ADR-0006](../../docs/adr/0006-settings-scope-cascade.md), [ADR-0010](../../docs/adr/0010-storage-ports-ids-and-migrations.md), [ADR-0023](../../docs/adr/0023-ui-primitives-section.md), the research note [feature-integration](../000-architecture-foundation/research/feature-integration.md), [skills/prdash-ui](../../skills/prdash-ui/SKILL.md), [skills/prdash-security](../../skills/prdash-security/SKILL.md)

**Status**: approved at the plan gate (PO review on PR #572, 2026-12-17; all eleven questions answered as the defaults); **resumed** on 2026-12-17: real PRs reached the queue (#609), so Focus is built against what users see. Amended the same day for unknown facts and hidden drafts (D14). Tasks are synced to issues; see [tasks.md](tasks.md).

## Summary

F03 fills the `focus` section (tier 6) and its web half, and builds the screen users land on:

1. **A read model over the criteria engine (server)**: for each candidate PR the Full queue reads, Focus asks the engine which `focus.<reason>` view criteria match and which `urgency` criteria match, at the PR's repo scope, then removes what the user has snoozed, hidden or held while away, sorts, and counts. Membership is data (F17); presentation (order, icon, tag, card, actions) is code (the `FocusReason` extension point).
2. **Local state**: four small tables (`snooze`, `hide`, `follow_up`, `away_state`, plus `away_route`), one consumer that wakes snoozes from the change-event log, one internal event, one Activity kind.
3. **Ownership detection (`facts`)**: a pure CODEOWNERS and required-reviewer path-policy matcher and its fact provider (US2).
4. **Web**: the Focus screen (Critical, the five reason blocks, cards, Your PRs, the Away banner and list, the review-slot chip), the snooze and Not me menus, the "Why is this here?" popover, the keyboard model, and the Settings → Focus and urgency panel.
5. **Posts go elsewhere.** A reply, a reviewer change, Merge or Auto-merge, Re-run, Nudge and Route to backup are sent through `actions` by the UI with a click-minted action id and, where required, a confirmation. Focus's server holds no write port.

What exists: the `focus` row in `sections.json` (dependencies: ranking, review, conversations, facts, credentials, criteria, settings, ui), the `FocusReason` and `SystemAlertSource` declarations, the criteria engine with its catalogue (including `ownership.viewerOwns`, `mentions.unansweredOfViewer`, `threads.waitingOnViewer`, `wait.vsSla`, `ai.raised`), the nine `urgency` criteria in `packs/builtin.json`, the Full queue's `QueueReadPort`, `byRank` and `rescore`, `ScreenRegistration`, the shortcut table, `Toast`, `ConfirmDialog`, `Menu`, `Popover`, `Tag`, `CardList` and the states in `ui`, the connectors' `getOwnershipRules` and the neutral `OwnershipRule`, and the event log with `snooze.woke` and `clock.tick`. What does not: every Focus table, the read model, the reasons, the matcher, the screen, the API and the panel.

## Technical Context

**Language/Version**: TypeScript 5.x strict on Node.js 22; the existing npm workspace.

**Primary Dependencies**: none new. The CODEOWNERS pattern matcher reuses the `criteria` section's own linear-time glob only if `criteria` exports it through its `index.ts`; otherwise `facts` carries its own gitignore-style matcher (a dynamic program, no regular expressions, as F17's was written, because a library's glob-to-regex translation can backtrack on a hostile pattern, and a CODEOWNERS file is repository-supplied text).

**Storage**: SQLite through the storage ports. One migration, owned by `focus`, for `snooze`, `hide`, `follow_up`, `away_state`, `away_route`, behind a new `FocusStateStore` contract; the adapters live in `server/src/sections/storage`. The Focus list has no table. See [data-model.md](data-model.md).

**Testing**: Vitest per section, test-first for the pure logic (the read model's order and exclusions, the reasons, the snooze wake function over event sequences, the ownership matcher over tables of overlapping rules, the hostile-text corpus); integration over the in-memory settings store, the real criteria engine and the mock platforms' request logs; Playwright against the mocks at 390, 768 and 1440 with `@AC-F03-x.y` tags; Storybook stories for each state of each component; a benchmark for FR-020; a perf test for SC-F03-2.

**Target Platform**: as F00. Linux (CI) and macOS built; Windows later.

**Performance Goals**: building Focus from 500 candidates adds under 20 ms to the engine's own evaluation (FR-020); the screen re-renders 500 candidates' worth of changes without losing focus or the selection; first interactive card within the Full queue's render budget (SC-F03-2).

**Constraints**: no write port in `focus`; no AI fact in a snooze or hide decision; PR text only as text; no credential anywhere; Critical static; every size from the shared primitives and tokens; the web `focus` section imports only `@prdash/shared` and `ui`; nothing under `server/src/sections/criteria`, `ranking`, `sync`, `connectors` or `credentials` is changed by this feature (see [Dependencies](#dependencies-on-other-sections)).

**Scale/Scope**: hundreds of candidate PRs, tens of Focus entries, a handful of local-state rows.

## Constitution Check

See the [spec's table](spec.md#constitution-check-mandatory). The load-bearing rules are IV (D7: no write port, a request-log proof, intents minted per click), I and II (no Approve on a card; the AI label and state), VII (D1: membership is data) and VIII (D3 and D11: static Critical, icons and tags). No violation. Question 1 records the one place where the plan reads two sources together (ADR-0014 says Focus reasons stay code; the brief wants the filter to be criterion-driven); the plan satisfies both, and [Complexity Tracking](#complexity-tracking) lists it.

## Project Structure

### Documentation (this feature)

```text
specs/003-focus/
  github/        snapshot of epic #4 and its sub-issues (pulled, never edited by hand)
  spec.md        the epic's ACs, constitution check, platform notes, backlog, open questions
  plan.md        this file
  data-model.md  the five tables, the three settings keys, the ten built-in criteria, the API shapes, the events
  tasks.md       tasks mapped to the existing sub-issues, with the proposed new slices
```

### Source code

```text
packages/contracts/src/ranking-and-focus.ts             FocusReason gains `section`, `applies` receives matches (decide 1.1.0 or 2.0.0 with check:contracts)  [T002]
packages/contracts/src/focus-state-store.ts             the local-state port (new, 1.0.0)                                                                       [T002]
packages/contracts/src/activity.ts                      additive `focus` Activity kind                                                                          [T002]
packages/shared/src/api.ts                              Focus routes and types, LIVE_KEY_FOCUS                                                                  [T005]
server/src/sections/focus/                              tier 6
  domain/   build.ts (the read model), reasons/*.ts (the five), urgency.ts, snooze.ts, hide.ts, away.ts, slots.ts, explain.ts, candidates.ts
  app/      settings.ts, service.ts (local state, Activity, events), consumer.ts (wake, re-derive, live key)
  adapters/ fixture-facts.ts (dev and e2e provider, retired id by id)
  api/      handlers.ts
  test/     unit, wake table, hostile corpus, store suite
server/src/sections/facts/                              scaffold from F17 T012 (or its own, see D5)
  domain/ownership.ts, app/ownership-provider.ts, adapters/ownership-rules.ts                                                                                  [T021, T022]
server/src/sections/storage/                            the migration; adapters/sqlite-focus-state-store.ts                                                     [T003]
server/src/registrations.ts, service-handlers.ts, bin/dev-sources.ts   reasons, settings, provider and routes registered
web/src/sections/focus/                                 FocusScreen, Critical, CriticalRow, ReasonTiles, FocusCard, WhyPopover, SnoozeMenu, NotMeMenu, AwayBanner, SlotsChip, FollowUps, SettingsPanel, stories
web/src/main.tsx                                        the composition root hands the shell the focus registration and the Settings panel
packs/builtin.json                                      the ten Focus view criteria                                                                             [T006]
e2e/focus/                                              Playwright, tagged with AC ids, three viewports
e2e/shell/screen-widths.spec.ts                         Focus added to the six-width run (F18 T014)                                                             [T040]
e2e/perf/focus-first-open.perf.ts                       SC-F03-2
mocks/github  mocks/ado                                 CODEOWNERS and branch-policy scenarios, mention, push, check and reply events, a request while away  [T022, T033]
docs/visuals/F03-focus/                                 retaken                                                                                                 [T042]
```

`sections.json` already has `focus` with its dependencies; T001 adds nothing there. The web half uses `ui`, which the row already lists. `facts` is declared (tier 4); F17's T012 creates its directories, and if F03 starts first T021 creates only `domain/ownership.ts` and `index.ts` and F17's scaffold merges around it.

## Design decisions

### D1. Membership is data; presentation is code

A **reason** is a code registration: `{ id, order 1 to 5, icon, tag, section: 'focus.<id>', card(match, snapshot) }` implementing `FocusReason` (contract change in T002). Which PRs it matches is not in that code. The host asks the criteria engine for the enabled `view` criteria whose `then.section` is `focus.<id>` (the ten in [data-model.md](data-model.md#the-built-in-focus-criteria-data-added-to-packsbuiltinjson-by-t006)), evaluated at the PR's repo scope with the user's own settings overrides, and a reason matches when any of them is `true`. `unknown` never matches, and the Why popover names the unknown fact (F17's three-valued logic). The matched criteria are passed to the reason's `card` builder, which reads their labels (the pills of "Your PR needs you") and calls `explain` for the popover. Consequences: AC-F03-6.8 (an override at one project applies there only) holds because the engine, not Focus, resolves the scope; F17's "New view from this one" can add a Focus reason view to a section the user names; a team can switch off the "ready to merge" need without a release. What the data cannot do is add a **sixth reason**: that is a new registration, a new tile and a new key, which is the extension point as constitution VII names it. ADR-0014's "Focus reasons stay code" is kept for presentation and amended with one line for membership (T044). Question 1, ruled yes.

### D2. The candidate set, and what is evaluated where

Focus reads the same candidates as the Full queue: `QueueReadPort.list(who)` from `ranking`'s public surface (the open PRs that concern the user, already scored by `rescore`, ties by `byRank`). It does not re-read the cache and does not score. For each candidate it builds a `FactSnapshot` through the engine's `buildSnapshot` and evaluates the `view` and `urgency` kinds once per PR, so one pass answers every reason and every urgency criterion (the engine's fact-to-criteria index means a changed fact re-evaluates only the criteria that read it). Until F01's read path, F04's facts and F07's conversations replace the fixture queue, the facts Focus needs that the fixture queue does not carry come from `adapters/fixture-facts.ts`, a dev and e2e `FactProvider` that declares only catalogue ids and is registered only in `bin/dev-sources.ts`; each real provider that ships removes its ids from it, and a parity test keeps membership fixed while it does. It is declared scaffolding with an owner, the same device as F17's bridge in `ranking`. Open question 3.

### D14. What Focus reads today: real candidates, unknown facts, hidden drafts (amendment 2026-12-17)

`QueueReadPort.list(who)` now has a real adapter (`ranking/adapters/cache-queue.ts`, F02 plan D5a, #609): the candidates are the cached open PRs through sync's visibility rule. Three consequences for Focus.

1. **A card never guesses.** The adapter marks `risk`, `repliesWaiting`, `newCommits`, `approvals.need`, `conflict` and the AI state `unknown` with a cause. `FocusCard` carries those as an explicit `unknown` value with its cause, never as 0, false or a good state (T005's TypeBox schema has no default that could turn one into the other), and each reason's `card()` writes "not known" where the value is unknown. The engine is three-valued, so a `view.focus.*` criterion that reads an unknown fact is `unknown`, not true, and the PR is not in that reason. `buildFocus` counts the PRs a reason left out for that cause and returns them as `leftOut: { reason, count, because }[]`; the tile hint and the Why popover show them (FR-021, T007).
2. **Hidden drafts are not candidates.** The draft rule belongs to the queue (epic #3 AC-F02-1.5, agent B). Focus takes its candidates from the port with that rule applied and reads `hiddenDrafts` from it; `candidates.ts` also drops `draft === true` itself when the port says the setting is off, so Critical, Other, Your PRs, the tile counts and the count cannot include one even if an adapter forgets. The setting key is the queue's; Focus resolves it through the settings resolver and keeps no copy (FR-022, T007).
3. **The fixture provider shrinks.** `adapters/fixture-facts.ts` still supplies, in the dev server and e2e only, the facts the real adapter marks unknown, so every state can be shown; in the installed app those facts stay `unknown`. A test asserts the installed composition never registers the fixture provider.

### D3. Critical, hide and snooze

`urgency.ts` evaluates the enabled `urgency` criteria and adds the alerts of every registered `SystemAlertSource` (F12's expiring credential, only for a source with open PRs the user is involved in). An item's level is its criterion's `then.urgency`, the strongest across the criteria it meets (Now above Today above Soon); items sort by level, then score (`byRank`); an alert sorts by level and then by label. Critical is rendered as a list in that order with no fold, no rotation, no animation and no height cap; above `focus.criticalWarnAt` it shows the warning and a link to Settings → Focus and urgency. A PR in Critical is removed from Other before counting, so the tile counts and the page count follow by construction (AC-F03-1.4, 1.9). **Hide** (1h, on a Critical row) writes a `hide` row; Critical drops the subject until `until_at`, Other keeps it with a clock tag when it has a reason (question 4), and an expired hide is simply not consulted, so a still-urgent subject is back at the next evaluation with no wake event. **Snooze** removes a PR from Other; Critical ignores snooze (question 4). An evaluation is a pure function of `(candidates, matches, alerts, state, now)`, so every rule above is a table test with a fixed clock.

### D4. The reasons, one module each

`requested` shows who requested it and when, and "via" a team or group (from `reviewer_request`); `raised` shows the top finding by severity, labelled "AI suggestion, may be wrong", with file:line, the model, its age and "+N more", read from the agent-runner's findings through a read port (a dev fixture until F09 and F10); `owner` shows the matched rule, its pattern, "via" and the number of owned files (from D5's matcher); `mentioned` shows an excerpt of the comment (at most 280 characters, text only), the author, the age and the location, read from conversations' port; `yours` shows each matched need as a pill and up to two waiting comments. Each module is a pure function from the match and the snapshot to the card block in [data-model.md](data-model.md#focus-entry-derived-the-apis-shape), with the actions it offers; an action whose `actions` kind or composer does not exist yet is returned `disabled` with its reason, and the web renders it in the shell's disabled-with-reason convention (question 7). No reason module imports `actions`, `connectors` or `agent-runner`.

### D5. Ownership detection lives in `facts`

`facts/domain/ownership.ts` is a pure function `matchOwnership(rules, changedPaths, me)` over the connectors' neutral `OwnershipRule[]` (`pattern`, `owners`, `source` `codeowners` or `path-policy`, `order`, `required`) and the user's identities and teams from the directory: for each changed path the last matching rule in `order` decides (GitHub CODEOWNERS), a `path-policy` rule matches by its path filter and `required` (Azure DevOps), an owner token is the user, a team the user belongs to, or an email, and the result is the owned files with `{ path, rule, pattern, via }`. The provider fills `ownership.viewerOwns` and `ownership.ownedFiles`. A team or group the credential cannot read makes the fact `unknown` for that platform and marks the reason degraded through the directory's `codeowners-teams` note. **Dependency**: sync does not store ownership rules today (F01's data model dropped the table until a consumer needs it). Focus is that consumer: it needs sync to fetch `getOwnershipRules(repo, ref)` per repo default branch (and the branch policies for Azure DevOps), cache them, and refetch on `policy.changed` ([Dependencies](#dependencies-on-other-sections), DEP-2). Until then the rules come from the mocks through a test adapter. The matcher is the work of #43 and is proven on both platforms' real layouts.

### D6. Snooze: a wake function over the event log

A snooze row stores what the user asked for and where in the log they asked (`since_seq`). A `focus` consumer, with its own cursor, reads change events in `seq` order and asks `wakes(snooze, events, now)`: `author-push` wakes on a `pr.pushed` that moves the head off `base_head_sha`; `checks-pass` wakes on a `check.changed` after which every required check on the new head is `success`, or at the fallback deadline when the PR has none (the row then says "checks never ran"); `reply-to-me` wakes on a `comment.added` by an account whose kind is `person`, on a thread the user is in or a comment that mentions them, never a `bot` or `service` kind (the neutral model already carries the kind; a pipeline comment is one); `for-hours` and `tomorrow` wake on `clock.tick` at `wake_at`, with "tomorrow" meaning the next business day (the active-hours and holidays settings, AC-F00-9.5) at `focus.morningHour` in the Global time zone. On a wake the consumer sets `woke_at`, appends `snooze.woke`, publishes `LIVE_KEY_FOCUS` and writes the Activity entry. The app being closed loses nothing: the consumer catches up from its cursor on start. A PR that merges or closes ends its rows with `woke_reason = closed`. No AI fact enters a wake decision (a test over the module's imports asserts it).

### D7. Focus has no write port

`focus` depends on `ranking`, `review`, `conversations`, `facts`, `credentials`, `criteria`, `settings` and `ui`; `actions` is a tier-6 neighbour, not a dependency, and `connectors` is not either. Everything that posts is an `actions` call made by the card's click: the web asks `actions` for an intent bound to the exact kind and PR and surface (`focus-card`), shows the confirmation (`ConfirmDialog`, action-named primary, "what is posted, who sees it, can it be undone", focus on the primary as F18 defines), and sends the action id with the call. Hand off is a `reviewers` write (add the teammate, remove the user's own request) with the platform differences in the spec's table (a team request cannot be removed by a member; a policy-required reviewer stays required, and the confirmation says so); decline is a `comment` plus removing the request; ask for help is a `comment` mentioning the person; Route to <backup> is the same `reviewers` write from the Away list. Merge, Auto-merge, Re-run and Nudge are `actions` kinds F05 and F15 build. Focus supplies the **inputs** to those calls read-only: the candidate teammate (lowest load from the directory), the platform's word, and whether the platform says the PR can merge (`readiness.mergeable`, `readiness.autoMergeOn`). Snooze, hide, away and follow-ups are local and need no action id, but each is an Activity entry written at the click.

### D8. Away mode

`away_state` holds the window and the backup; the Away list is derived from `review.requested` events for the user after `started_at` (D2's snapshot gives the PRs). While away, a held PR is excluded from Other, from the tile counts, from the nav count, from the SLA and `wait.onViewer` signals Focus passes on, and from the load the directory shows; Critical keeps urgency items that were already Critical and system items (a credential about to expire is not a request). Nothing is written to a platform when a request arrives: the integration test runs a request on the mock while away and asserts the request log holds no write (FR-015). "Route to <backup>?" is a per-PR button that sends the D7 reviewers write on click and records `away_route`; "I'm back" ends the state and shows the held PRs, which then count normally. The banner is a shell-wide component rendered by the screen under the header.

### D9. Review slots and load

`slots.ts` counts reviews in progress from `review`'s read port (a PR with a viewed mark or an unsent draft; question 10) against `focus.reviewSlotCap`; the header chip reads "Reviews 3/5" with a tooltip. At the cap, a new `requested` card carries a suggestion tag naming the lowest-load teammate of the owning team (the directory's load; `load-by-team` degrades to "no suggestion" when teams are unreadable) with a one-click hand off that goes through D7's confirmation. Away-held requests do not count against the cap (AC-F03-6.6).

### D10. The API, the live channel and the count

One read route returns the whole Focus projection (the screen is small; paging is not needed at hundreds of candidates, and the tile counts must cover everything), one route returns the count, one returns the popover. All are reads over the same projection function, so the nav count and the page cannot disagree (AC-F03-1.9). A `focus` consumer re-derives on the events in [data-model.md](data-model.md#events) and publishes `LIVE_KEY_FOCUS`; the screen refetches on it. The nav badge is the shell's: F18 adds an optional `badge` to `ScreenRegistration` ([Dependencies](#dependencies-on-other-sections), DEP-3).

### D11. The web screen

Focus registers as the `focus` tab with `layout: 'page'`. A pinned strip holds the review-slot chip, the Away control and the five reason tiles (`position: sticky`; a one-row scrollable chip row at 390 px, a slim row once the page has scrolled, FR-018). Below it Critical, then Other (PRs by others by score, then the user's own PRs under "Your PRs"), each section a title and a count. Critical rows and cards are one keyboard ring built on `ui`'s `card-nav` helper, so `j` and `k` pass from the last Critical row to the first card; `enter` opens the review (`#review=<pr>`); `s` and `d` open the Snooze and Not me `Menu`s (arrow-key navigable, closed by outside click and `esc`, flipped to stay on screen: UX-16); a click selects a card and the selection is in the address (`sel`) so Back returns to it (UX-10, AC-F18-1.1). The reason filter is `ff` in the address (`owner`, `requested`, `raised`, `mentioned`, `yours`). Icons and tags come from `ui` (`Icon`, `Tag`), colour is never the only signal, the score and the reason icons open one `Popover`, and a reason the active filter implies is left off the card. Toasts with Undo use `useToast`; confirmations use `ConfirmDialog`. Hostile text is rendered through the same text-only components as the queue.

### D12. The Settings panel

Settings → Focus and urgency (`#tab=settings&scope=global&stab=focus`) is a panel registered through `settingsPanels`. It lists the nine urgency criteria and the credential alert with, for each, an on/off switch and its thresholds as typed fields (the criterion's `params`), written through F17's list and override API at the scope in the address (a project may change `enabled` and `params` only: F17 question 6), the current count of items each criterion puts in Critical and the total (the epic's "Settings shows the current count"), and the three `focus.*` keys; a "Criteria" link opens F17's editor at the criterion (`crit=<id>`). It builds no editor of its own.

### D13. AI, hostile text and secrets

The AI state is one of the six values on every card, never "clean". The raised card's finding is an excerpt shown as text under the label "AI suggestion, may be wrong" with the model and age; "+N more" opens the review at the findings. AI facts reach Focus only as `ai.raised` and the severity facts (raise-only in F17's floors); they can put a PR in Focus or Critical and can never take one out, and no module in `focus` reads an `ai.*` fact to decide a snooze, a hide, a hold or a suggestion (a test over the module asserts it). A title, a mention, a comment, a finding or a branch name is text: truncated at a fixed length, escaped by the component, never put in a log, never a criterion value except through `containsAny`. The expiring-credential item shows the source's name and a date and links to Settings → Credentials; nothing about the credential is read.

## Dependencies on other sections

Written as dependencies, not done here: the brief keeps `criteria`, `ranking`, `sync`, `connectors` and `credentials` out of this feature, and other agents' `specs/` folders. Each row says what Focus needs, who owns it, and what Focus does until it exists.

| # | Needs | Owner | Until it exists |
|---|---|---|---|
| DEP-1 | A new catalogue fact `reviews.byOthers` (int); confirm `wait.vsSla` is the wait since opened or last re-request when the viewer is the author, or add `wait.sinceRequest` | F17 (`criteria` catalogue); F14 for the metric | `view.focus.yours-sla` is added disabled and the need pill is absent; the fixture provider fills the id so the story can be built |
| DEP-2 | Sync fetches and caches `getOwnershipRules(repo, ref)` per repo (and Azure DevOps path policies), refetched on `policy.changed`, readable through sync's `index.ts` | F01 (`sync`) | the matcher is built and proven over rules from the mocks through a test adapter (T021); the provider (T022) is blocked on this for live data |
| DEP-3 | An optional `badge` on `ScreenRegistration` and the nav tab (a count, a live key, an accessible name "Focus, 11 need you") | F18 (`shell`) | AC-F03-1.9 is proven on the page and the count route; T018 is blocked for the nav half |
| DEP-4 | `expiringCredentials(now)` as a `SystemAlertSource`, with the count of dependent PRs injected from sync | F12 (T020, #526) | the Critical section accepts any registered `SystemAlertSource`; a test double proves AC-F03-1.8 until F12 ships |
| DEP-5 | `actions` kinds `reviewers`, `reply`, `merge`, `auto-merge`, `rerun-checks`, `nudge`, `comment` with their confirmations | F05 (merge, reviewers, re-run), F07 (reply), F15 (nudge) | the control is disabled with its reason (question 7); T026, T029, T035 and T037's Route are blocked |
| DEP-6 | `mentions.unansweredOfViewer`, `threads.waitingOnViewer` and the mention's text, author, location from a conversations read port; the composer | F07 (`conversations`) | the fixture provider; the reply composer is F07's |
| DEP-7 | A read port for reviews in progress (viewed marks, unsent drafts) and the `#review=` route | F06 (`review`) | a fixture supplies the count; Review opens the review route the shell already resolves |
| DEP-8 | A read port for the latest run's top finding, model and raise state per PR and scope threshold | F09, F10 (`agent-runner`) | the fixture provider (Phase 2) |
| DEP-9 | `ranking`'s `rescore` factors for the top three signals, already exported; the F17 bridge provider and `view` criteria for the queue's fixture facts | F02, F17 T015 | Focus's fixture provider fills what the bridge does not |
| DEP-10 | Directory load per person and per team, and the people list for the backup | F01 US6, F02 US6 (`directory`) | the in-memory directory store with a fixture load |
| DEP-11 | The interaction recorder's `snoozed` kind (exists) and a `focus` Activity kind (an additive contract change this feature makes, T002) | F13, F02 (`activity`) | none: T002 adds it |
| DEP-12 | F17's list, override and save routes and its editor deep link (`crit=<id>`) | F17 (T011, T022) | the Settings panel (T019) lists and links; its write controls wait |
| DEP-13 | The ten criteria in `packs/builtin.json`, after pack version 2 | F17 T016, then F03 T006 | sequenced: T006 starts when T016 merges |
| DEP-14 | The draft rule in `QueueReadPort` (`hiddenDrafts` and the "Show draft PRs" setting key) | F02 (`ranking`, agent B, AC-F02-1.5) | `candidates.ts` drops `draft === true` itself with the setting read as off; T007 proves it with a draft in every position |

## F18 tasks that wait on Focus, and how this plan lets them finish

| F18 task | Waits on Focus for | What F03 builds, and the proof |
|---|---|---|
| T003 (Back keeps tab, view, selection, Focus filter and scroll) | the Focus filter and selection in the address | `ff` and `sel` ride in the address; opening Settings from the criteria link and pressing Back returns to the same filter and selection (T017, T020); `@AC-F18-1.1` |
| T014 (six widths for each main screen) | Focus as a screen | T040 adds Focus (with Critical rows and a selected card) to `e2e/shell/screen-widths.spec.ts`; `@AC-F18-3.2` |
| T017 (the Undo toast) | a caller | snooze, un-hide and follow-up use `useToast` (T034); proof stays `@AC-F18-3.6` |
| T020 (review on a phone, `@AC-F18-5.1`) | the Focus half: triage by touch at 390 | `e2e/focus/phone.spec.ts` opens Focus, filters by the chip row, selects a card and taps Review with 44 px targets (T040); F06's PR completes the review half and tags the whole flow |
| T021 (list to PR to review, step by step) | the first list | the Review button pushes `#review=<pr>`; Back returns to the same filter, selection and scroll (T040) |
| T019 (phone specifics) | nothing of F03's | the action bar waits for F05 and F06 |
| FR-009 (Focus tiles as a scrollable chip row) | F03 | T011 |
| T007 (a deep link to a PR you can't see opens Focus) | the real screen | T010 replaces the empty placeholder; the existing resolver is unchanged |

## Phases and order

```text
prereqs (built): F00 foundation and ui primitives, F01 event log and cache, F02 read port and scorer, F17 engine and the nine urgency criteria, F18 shell, route, shortcut table, toast, confirm
Phase 1  Setup           T001                  the section scaffolds
Phase 2  Foundational    T002-T010             contracts, tables, settings, API types, the ten criteria, the read model, reasons, service and routes, the empty screen   (M1)
Phase 3  US1 layout      T011-T020             tiles, Critical, urgency and hide, "requested", cards, Why, keyboard, the count, the Settings panel, proof                (M1; T012, T013, T019 and the Critical and settings specs are M2)
Phase 4  US2 owners      T021-T024             the matcher, the provider, the card, proof                                                                                 (M2)
Phase 5  US3 mentions    T025-T027             the card, reply, proof                                                                                                    (M2; reply waits for F05 and F07)
Phase 6  US4 your PRs    T028-T030             pills, actions, proof                                                                                                      (M1; actions wait for F05)
Phase 7  US5 raised      T031-T032             the card, proof                                                                                                            (Phase 2)
Phase 8  US6 workload    T033-T039             snooze, Not me, slots, away, follow-ups, proof                                                                            (M2, M4)
Phase 9  Polish          T040-T045             F18 hand-offs, ac-proof.json, visuals, perf, docs, converge
```

Smallest useful release inside F03 (the M1 spine, as the PO moved the milestones on 2026-12-17): T001 to T011, T014 to T018, T028 and T040, with the tiles, filters, Why, keyboard and count specs of T020. That is #42, #87, #88, #89, #45's read side and #134's menus and selection: the screen users land on, with the five reasons, the explanation, the keyboard and the count, and every posting control honestly disabled. M2 adds the Immediate action bar (#47), code owners (#43), mentions with reply (#44), snooze and Not me; raised by auto-review (#48) is Phase 2, which replaces M3 and M5; slots, follow-ups and away are M4.

## Proof for every AC

`ac-proof.json` is added by T041, when the tests exist (`check:ac` fails a declaration that points at nothing). Planned proofs, Playwright at 390, 768 and 1440 unless a different kind is named:

| AC | Proof | Where |
|---|---|---|
| 1.1 | unit (property: no entry without a reason or an urgency match; section order) and e2e | `focus/test/build.test.ts`; `e2e/focus/focus.spec.ts` |
| 1.2 | unit (order table: Now, Today, Soon, then score; ties) and e2e (no fold, no animation: `prefers-reduced-motion` not needed) | `focus/test/build.test.ts`; `e2e/focus/critical.spec.ts` |
| 1.3 | unit and e2e (criteria loosened through the API until six rows; the warning and its link) | `focus/test/build.test.ts`; `e2e/focus/critical.spec.ts` |
| 1.4 | unit (Critical and Other are disjoint; tile counts cover Other only) and e2e | `focus/test/build.test.ts`; `e2e/focus/focus.spec.ts` |
| 1.5 | e2e (click, second click, "Show all", `1` to `5`, pinned at scroll, `ff` in the address) | `e2e/focus/tiles.spec.ts` |
| 1.6 | unit (a hidden item returns after the hour only if still urgent; fixed clock) and e2e (hide, Unhide) | `focus/test/hide.test.ts`; `e2e/focus/critical.spec.ts` |
| 1.7 | unit (a table over the nine criteria and the alert: a fixture PR starts and stops meeting each) and integration (the real engine over the pack) | `focus/test/urgency.test.ts`; `server/test/focus-urgency.test.ts` |
| 1.8 | integration (an alert from a `SystemAlertSource` double, then F12's, for a source with open PRs) and e2e (the system item and its link) | `server/test/focus-urgency.test.ts`; `e2e/focus/critical.spec.ts` |
| 1.9 | integration (the count route equals the page's Critical plus Other, with and without an away hold) and e2e (the nav badge when F18 lands) | `server/test/focus-api.test.ts`; `e2e/focus/focus.spec.ts` |
| 2.1 | unit (a table of overlapping rules, nested teams, owners as users, teams and emails) and integration (both mocks' rules) | `facts/test/ownership.test.ts`; `server/test/focus-ownership.test.ts` |
| 2.2 | unit (path filters, groups) and integration (Azure DevOps mock) | same |
| 2.3 | e2e (rule, pattern, via, owned-file count, the `codeowner` tag) | `e2e/focus/owner.spec.ts` |
| 3.1 | e2e (comment excerpt, author, age, location, text only) | `e2e/focus/mentions.spec.ts` |
| 3.2 | integration (the mock's request log: one reply on the right thread, nothing else) and e2e (the reason clears); blocked by F05 and F07 | `server/test/focus-reply.test.ts`; `e2e/focus/mentions.spec.ts` |
| 4.1 | e2e (a pill per need, both platforms) | `e2e/focus/yours.spec.ts` |
| 4.2 | integration (mergeable and not, each platform's word) and e2e (the confirmation); blocked by F05 | `server/test/focus-merge.test.ts`; `e2e/focus/yours.spec.ts` |
| 5.1 | unit (AI never removes or lowers: a raised finding adds a reason only) and e2e (the label, file:line, model, age, "+N more") | `focus/test/reasons.test.ts`; `e2e/focus/raised.spec.ts` |
| 6.1 | e2e (no Approve control in any card, Critical row or menu, at three widths) and stories | `e2e/focus/focus.spec.ts` |
| 6.2 | e2e (hover, focus and tap open the popover with every reason, urgency, the top three signals and the scope) | `e2e/focus/why.spec.ts` |
| 6.3 | unit (the wake table: each event, bots and pipelines ignored, the fallback) and integration (events on the mock) and e2e (Undo) | `focus/test/snooze.test.ts`; `server/test/focus-snooze.test.ts`; `e2e/focus/snooze.spec.ts` |
| 6.4 | integration (request logs on both mocks, the reviewers after confirm) and e2e (the confirmation text); blocked by F05 | `server/test/focus-notme.test.ts`; `e2e/focus/notme.spec.ts` |
| 6.5 | unit (slots) and e2e (the cap, the suggestion) | `focus/test/slots.test.ts`; `e2e/focus/away.spec.ts` |
| 6.6 | integration (no write when a request arrives while away; Route posts only on click) and e2e ("I'm back") | `server/test/focus-away.test.ts`; `e2e/focus/away.spec.ts` |
| 6.7 | e2e (every key, Critical rows in the ring, the footer, no key while a button has focus) | `e2e/focus/keys.spec.ts` |
| 6.8 | integration (an override at one repo changes that repo's PRs only) and e2e (the panel) | `server/test/focus-scope.test.ts`; `e2e/focus/settings.spec.ts` |
| 6.9 | e2e (icons and tags with names and tooltips, an implied reason left off, no explanatory sentence, axe in both themes) and stories | `e2e/focus/focus.spec.ts` |
| SC-F03-1 | integration (the fixture set under default criteria holds at most 5 in Critical; the panel shows the count); the pilot figure is F14's | `server/test/focus-urgency.test.ts` |
| SC-F03-2 | perf (open to first actionable card; `enter` opens the review in one keystroke) | `e2e/perf/focus-first-open.perf.ts` |
| FR-015 | integration (the request log holds no write from a render, a wake, a hide, an arrival) | `server/test/focus-no-write.test.ts` |
| FR-020 | check (`npm run bench:focus`, 500 candidates) | `server/src/sections/focus/bench` |

## Risks

| Risk | Mitigation |
|---|---|
| The ten criteria collide with F17's pack work (T016) | sequenced: T006 starts after T016 merges; it adds ten items and touches no existing one; a test asserts each validates and reads only catalogued facts |
| `reviews.byOthers` and `wait.vsSla` for authored PRs do not exist as needed | DEP-1; the criterion ships disabled until the fact does, and the fixture provider lets the story be built; the PO ruled (question 2): the F17 agent adds `reviews.byOthers`; the open point is whether `wait.vsSla` suits an authored PR, which F17 or F14 confirms when it adds the fact |
| Ownership rules are not cached by sync (DEP-2) | the matcher is pure and proven over mock rules; T022 is the only task that waits; the card says "ownership unknown" for a repo with no cached rules, never "not owner" |
| Posting controls cannot work in M1 | disabled with their reason in the shell's convention (question 7); their tasks carry the proofs and unblock with F05 and F07; no card is ever missing its Review and Open in source |
| Reason membership as data makes a bad criterion hide a card | a criterion that fails to validate is disabled by F17 and shows in its editor; the Why popover and the Settings panel show which criterion matched; "unknown" never matches and says why |
| Critical grows loose and fills the first screen | the warning above 5 with a link, the count in Settings, compact one-line rows that wrap at 390 px; the cap and the fold stay out by the epic's rule (question 5) |
| A wake event is missed (app closed, a poll gap) | the consumer catches up from its cursor in `seq` order; a time wake is a `clock.tick`, and the fallback deadline guarantees a return; both are table-tested |
| Three layouts and a pinned strip regress at 390 px | `e2e/shell/screen-widths.spec.ts` carries Focus at six widths (T040); stories per state; axe in both themes |
| Hostile PR text in an excerpt | text-only rendering, a fixed truncation, a hostile corpus in the unit suite, and no log line carries card text |
| The `FocusReason` contract change is a major bump | T002 decides 1.1.0 or 2.0.0 with `check:contracts` and `contracts:update` naming the version; no code implements the extension point yet, so no implementer breaks |
| Section dependency rule: `focus` may not import `actions` or `connectors` | the UI calls `actions` over HTTP; `focus` imports only its declared dependencies, and dependency-cruiser checks it |

## Complexity Tracking

| Item | Why | Simpler alternative rejected because |
|---|---|---|
| Reason membership as criteria while presentation stays code (D1) | the brief asks that "what needs me" be criterion-driven, ADR-0014 keeps reasons as code, and per-project overrides (AC-F03-6.8) need the engine's scope resolution | hard-coding the five rules breaks AC-F03-6.8 and F17's promise; making reasons wholly data cannot carry an icon, a card and actions |
| A dev fixture fact provider in `focus` (D2) | the owners of mentions, ownership, threads and findings are unbuilt, and Focus must be built and proven now | waiting for F04, F07 and F09 blocks the screen users land on |
| `away_route` as a table (D8) | the Away list is derived, but "routed" is a fact about a click | marking routed in `actions`' rows would make `actions` read Focus's concept |
| One read route for the whole projection (D10) | tile counts must cover everything and the screen is small | paging would make the counts a second query that can disagree with the list |
| Ownership matching in `facts` (D5) | `facts` owns CODEOWNERS and path-policy matching in the architecture, and F04 and F08 read ownership too | matching inside `focus` would duplicate it for the next consumer |
