---
description: "Tasks for F18 App shell: navigation, keyboard and accessibility"
---

# Tasks: F18 App shell: navigation, keyboard and accessibility

**Input**: [spec.md](spec.md), [plan.md](plan.md), [data-model.md](data-model.md)

**Epic**: [#123](https://github.com/wdonaldson/side-car/issues/123). **Synced 2026-12-16** by `/speckit-github-sync`: every task ends with its issue. New sub-issues under #123 are #277 to #282 (#280, About, is closed with the #207 evidence); #124 to #129 are reused, each with a comment saying which tasks it delivers. A task ends with `(#N)`; a task is done when the PR that says `Closes #N` merges ([constitution III](../../.specify/memory/constitution.md)). A task is done when the PR that says `Closes #N` merges.

**State legend** (honest about what already exists; most of the shell was built before it was planned):

- `[x]` **done**: merged to `main` (with the PR).
- `[ ]` with **Partial**: some of it is built and merged and the rest is named.
- `[ ]` with **Blocked by**: not buildable until another feature's screen exists.
- `[ ]` with nothing: not started.

**Tests**: required. Pure logic is written test-first; every AC gets a tagged proof `@AC-F18-x.y` (Playwright against the mocks by default; `unit` or `check` as declared in `ac-proof.json`, added by T027). The existing tests title their AC as `[AC-F18-x.y]` because the spec was not merged; T026 retags them.

**Prerequisites outside this feature** (tracked elsewhere): the primitives (F00 T059, done), F01 (the sync state behind the Synced chip), F02 (the queue and its columns), F03 (Focus), F05 (actions, the bottom action bar), F06 (the review screen), F07 (composers), F08 (multi-selection), the browser matrix job (#205).

## Format: `[ID] [P?] [Story] Description (issue)`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1 way back, US2 keyboard, US3 accessible and responsive, US4 links, US5 phones, US6 About, US8 empty states, sample data and a lost session

---

## Phase 1: User Stories 1 and 4 - Way back, links and history (P1, P2)

- [x] T001 [US4] Hash routes: `parsePlace` and `formatPlace` in the deep-link vocabulary, a canonical empty address, an unknown tab opens Focus, the page title names the screen. Merged in #207. Proves AC-F18-4.1 (reload and a copied link open the same place). (#124)

- [x] T002 [US4] Navigation by history push, so Back and Forward walk the app without leaving it; a refinement within a screen replaces the entry; focus moves to the heading on a navigation; a modified click is left to the browser. Merged in #207. Proves AC-F18-4.2. (#124)

- [ ] T003 [US1] "← Back to <place>" in the header of Settings, Team health and About, Esc does the same, scroll is restored. **Partial**: merged in #207 for those three screens (returns to the same tab, search and scroll); the Full queue's view, filters and selection ride in the address, and its list and details scroll (kept per history entry by `data-scroll-key` panes, in `web/src/shell/app/useRoute.ts` and `web/src/ui/SplitView.tsx`, and a phone's details close back to the list as it was, in `web/src/sections/ranking/QueueScreen.tsx`) come back after Settings, proved in `e2e/shell/back-state.spec.ts`; the Focus filter comes back when F03's screen exists. Proof `@AC-F18-1.1`. (#124)

- [ ] T004 [US1] A review's Back: after Repo settings (or another link) the review, file, diff mode and typed text are restored. Blocked by F06 and F07 (the review and its composer): F18 keeps the AC, and the owning feature's PR supplies the screen and the proof; the shell supplies `useDraft` (T011). Proof `@AC-F18-1.2`. (#124)

- [ ] T005 [US1] Clicking the active top tab closes a review to that tab. Blocked by F06 (F06's PR supplies the screen and the proof). Proof `@AC-F18-1.3`. (#124)

- [ ] T006 [US1] A multi-selection in the Full queue survives opening a review and coming back (the selection rides in the address, scroll in memory per entry: decision 4). Blocked by F02 and F08 (F08's PR supplies the proof). Proof `@AC-F18-1.4`. (#124)

- [x] T007 [P] [US1] The edge cases: a place that no longer exists (a PR merged meanwhile) returns to its list with a note; a deep link to a PR the user can't see says so and opens Focus. Test-first on the route resolver. Blocked by F02 and F03 for the real screens; the resolver and the note can land with a stand-in. **Done** with a stand-in status source (`standInPrStatus`: open from the queue's All open view, closed from History, anything else unseen); the real status comes with F06's review places and F01's by-key reads. Code in `web/src/shell`, proof in `e2e/shell/place-resolver.spec.ts`; the three Full queue tests in `e2e/ranking/queue.spec.ts` that linked to a made-up key now use a real open PR that is outside the view. (#124)

**Checkpoint**: every screen has a way back that restores the place.

---

## Phase 2: User Story 2 - Keyboard (P1)

- [x] T008 [US2] The key model: `keyAction(event, target)` acts only when focus is not on an interactive element; Enter on a focused button or link activates that element and fires no global shortcut. Merged in #207, with unit tests and e2e. Proves AC-F18-2.1. (#125)

- [x] T009 [US2] The shortcut table and the Esc ladder: one table of `{ screen, keys, label, available }` feeding the `?` list and the footer hints, screens add rows; Esc closes the innermost layer (menu, then modal, then composer, then Back) and never clears a multi-selection silently. Built: `web/src/shell/app/shortcut-table.ts` (the table, `registerShortcuts`, `useShortcutRows`; the `?` list and the footer hints on tablet and desktop read it) and `esc-layers.ts` (`useEscLayer` for a composer, `useEscSelection` for a multi-selection: Esc says what it would do, the second press clears). The modal rung is `Sheet` and `ConfirmDialog`; the composer's own ask before discarding is T011. Proof `@AC-F18-2.1` (e2e) and unit tests for the ladder. (#125)

- [x] T010 [US2] `ConfirmDialog` on `Sheet`: `role="dialog"`, an action-named primary that takes initial focus, Cancel, Tab trapped, Esc cancels, Cancel focused then Enter cancels, focus returns to the opener; stories for each state; proof at three viewports. Proof `@AC-F18-2.2`. Built: `web/src/shell/ConfirmDialog.tsx` over `Sheet` (F00 T059 gives the trap, Esc, focus return and `role="dialog"`; the Safari opener fix is PR #214), with unit tests, stories and `e2e/shell/confirm.spec.ts` at three viewports in both themes. (#125)

- [ ] T011 [US2] The composer's Esc rule and drafts: a `useDraft` hook holding typed text per place and anchor, asking before discarding on Esc, giving it back when the place is restored; no draft leaves the browser (ADR-0004). Proofs `@AC-F18-2.4` and, with T004, `@AC-F18-1.2`. Blocked by F06 and F07 for the real composer; the hook and its unit tests landed first. **Partial**: `web/src/shell/useDraft.ts` (text per place and anchor in memory, `escape` asks when there is text, `keep`/`discard`/`clear`, the innermost Esc layer while open, nothing written to storage) with unit tests; the composers, their `ConfirmDialog` question and the `@AC-F18-2.4` and `@AC-F18-1.2` proofs wait for F06 and F07. (#125)

**Checkpoint**: Enter and Esc never do a hidden thing.

---

## Phase 3: User Story 3 - Accessible, responsive, honest (P1)

- [x] T012 [US3] A shell-level run over the route table: for every registered place, axe and the contrast check in both themes at the six widths (1920, 1440, 1024, 768, 390, 360), so a place that forgets is caught. Proofs `@AC-F18-3.1`, `@AC-F18-3.2`. Built: `e2e/shell/route-table.spec.ts` reads the route table itself (`TABS` from `routes.ts`), so a place added to it is covered without editing the spec: axe (WCAG 2.2 AA, colour contrast included) in both themes and no sideways scroll at 1920, 1440, 1024, 768, 390 and 360. It found a real gap: with reduced motion the closed drawer still slid (AC-F18-3.7), fixed in `SplitView.css`. Sections' registered screens (F02 #319) join the run through the same table when their tabs register. (#126)

- [x] T013 [P] [US3] Tab reach and focus ring on every screen: every action available by mouse is reachable by Tab in reading order, with a visible ring, semantic controls only (no clickable spans). Built: the route-table run (T012, `e2e/shell/route-table.spec.ts`) also walks every place with Tab at 1440, 768 and 390 px and reports any control Tab never reaches, a trap, a clickable element that cannot take focus and any control without a name (`e2e/support/a11y.ts`), so a screen a section registers is held to it too. The focus ring itself is proven by the Tab-reach test in `app.spec.ts` (T031). (#126)

- [ ] T014 [P] [US3] The six-width proof for each main screen as it arrives (nothing overlaps, no sideways scroll, every action reachable). **Partial**: done for the shell's screens (merged) and, in `e2e/shell/screen-widths.spec.ts`, for the Full queue and History with their rows and a selected PR (sideways overflow, controls on top of each other, 44 px targets; History's inline Open on link is a known exception, #503); F03 adds Focus when it exists. Proof `@AC-F18-3.2`. (#127)

- [x] T015 [US3] Resizable columns: drag, ← and →, Home and double-click reset, widths kept per layout, the middle column never below 360 px, left divider only from 768 to 1279, none on phones; and, in F02's rows, hiding the lowest-priority cells as the middle column narrows (labels, then size, then age; title, status and AI state never hide; cards on a phone: decision 3, plan D12). **Done**: the columns are merged (F00 T059, proved under `@AC-F00-8.6`); the cell hiding is in F02's rows (`web/src/sections/ranking/queue.css`, by the width of the middle column): labels go under 40 rem, size under 32 rem, the wait under 26 rem, and the title, status and AI state never go. Proof `@AC-F18-3.5` in `e2e/ranking/queue.spec.ts` (resize by keyboard and drag, the hiding order at each width, the narrowest column at 360 px, Home brings the cells back, cards on a phone). (#277)

- [x] T016 [US3] System states: loading, empty with its cause and a way out, error, offline, rate-limited, partially synced and expired credential on every list and panel; "Synced 40s ago" live and clickable to sync now. **Done** for what exists today. Merged earlier: the loading, empty and error primitives, empty states that name their cause (AC-F18-3.4), search, and `SyncNotice` (now in `web/src/ui`: syncing, failed, rate-limited, expired credential, offline and partial, each with what is missing and what to do, beside the list so the cache stays readable; `e2e/shell/states.spec.ts`, `@AC-F18-3.3`, `@AC-F18-3.8`), and F01's Synced chip. This task wires them: `SyncBanner` in `web/src/sections/sync` maps the status of every source onto `SyncNotice` (`notice-state.ts`: expired credential, failed, rate-limited with when it resumes, partial, a first sync with nothing cached yet, and offline from the browser) and the shell shows it above every screen through a `notice` slot in `web/src/shell` (`AppFrame`, `Shell`), composed in `web/src/main.tsx`. So every list and panel, the Full queue and Sources included, says what is wrong and what to do; History and the screens still to come get it without work of their own. `sync` now depends on `ui` (`sections.json`, `docs/architecture.md`). Proofs `@AC-F18-3.3`, `@AC-F18-3.4`, `@AC-F18-3.8`: `e2e/sync/banner.spec.ts` at three widths over the real Full queue and Sources, with axe and 44 px targets. A stale or never-synced source shows no notice; the chip says those. (#128)

- [x] T017 [P] [US3] The Undo toast: 6 seconds, paused on focus or hover, announced politely, Esc dismisses, one at a time; reversible actions use it, irreversible ones use T010. Stories for each state. Proof `@AC-F18-3.6`. Built: `web/src/shell/Toast.tsx` (`ToastProvider`, `useToast().show({ message, onUndo })`, mounted by `Shell`; 6 seconds, held while it has focus or the pointer and resumed with what was left, a polite live region that is always in the page, Esc dismisses unless a dialog is open, one at a time, a Dismiss button for touch), 10 unit tests, 3 stories, `e2e/shell/toast.spec.ts` `@AC-F18-3.6` at three viewports with axe in both themes. Reduced motion (AC-F18-3.7): the slide-in only runs when motion is allowed. Not yet: handing `toast` to sections' screens through `ScreenProps` (after the registration seam, F02 #319, merges); the real reversible actions (snooze, hide, reassign) are other features'. (#278)

- [x] T018 [P] [US3] Consistent names for the same action and the same place (the six labels for entering a review, where "Open in GitHub" sits, Critical and the like), as the issue defines. Settled in the issue against the walkthrough's labels (`docs/learn/review-queue.html`); there is no separate list and nothing waits for the owner (decision 10). Built: the vocabulary is `packages/shared/src/names.ts` (Review, Open in <platform>, Critical, Snooze, Full queue, Back to <place>, and `count` so no screen writes "1 threads"), the glossary a person reads is `docs/learn/glossary.md` (a test fails if the two drift), and `OpenInPlatform` is the one component for leaving for the platform, placed by `ScreenHeader` at the right end of the header row, with an icon-only form for dense rows. Screens that do not exist yet (Focus cards, the review screen, queue rows) take their words from there when they are built: F03, F05 and F02 each prove it on their screen. (#129)

- [ ] T019 [US3] Phone specifics: a sticky bottom action bar, bottom sheets for menus, tabs in a bottom bar, the Settings scope as a picker, safe-area insets, `prefers-reduced-motion` (proof `@AC-F18-3.7`). **Partial**: the bottom navigation bar, menus as bottom sheets, safe-area insets and reduced motion are merged (the reduced-motion proof is not); the action bar needs F05 and F06; the scope picker needs F11. (#127)

---

## Phase 4: User Story 5 - Phones and tablets (P1)

- [ ] T020 [US5] Triage on a phone: at 390 px open Focus and a PR, triage and read its details, with 44 px targets (owner, 2026-12-17: no full review on a phone yet). Blocked by F03. Proof `@AC-F18-5.1`. (#279)

- [ ] T021 [US5] List to PR to review, step by step: the header Back and the browser Back return one step at a time. **Partial**: the push navigation and both Backs work for the screens that exist (History and the queue draft on a phone); the review step needs F06. Proof `@AC-F18-5.2`. (#124)

- [x] T022 [US5] Resizing reflows without a reload and keeps the place, 360 to 1920 px. Merged in #207. Proves AC-F18-5.3. (#127)

---

## Phase 5: User Story 6 - About (P1)

- [x] T023 [US6] About: says the app is a helper tool and the platforms are the systems of record (wording from the README section), lists version, data folder, sources and engines (no secrets), licence and links, reachable from the menu and from Settings, at three widths, with a failure state that keeps the statement. Merged in #207 with `Refs #123` (no sub-issue): the PO decided to create a sub-issue for About and let sync close it with the #207 evidence. Proves AC-F18-6.1 and AC-F18-6.2. (#280)

---

## Phase 6: Browsers

- [x] T024 [US2] Safari does not focus a clicked button, so a sheet or drawer could not return focus to its opener; the last pressed control stands in, and `Sheet` steps focus itself because Safari's own Tab skips buttons. Merged in #214 (Refs #148). Proof `@AC-F18-2.2` on WebKit. (#281)

- [ ] T025 [US3] The shell's specs pass on Chromium, and on Firefox and WebKit at the cross-browser pass (#442), with no engine-specific assumptions; the two gaps found by the first WebKit run are T031 and T032. Proof `@AC-F18-7.1`. **In progress**: the flakes WebKit showed on main are fixed one at a time, in `e2e/shell` and in `e2e/ranking` where the Full queue's tests run (the resize test, the scroll-back test and the source filter test wait on state, not timing). (#281)

---

## Phase 7: Polish

- [x] T026 Retag the existing shell tests `@AC-F18-x.y` (they are titled `[AC-F18-x.y]`) once the spec is merged, and keep `@AC-F00-8.6` where F00 owns the proof. Done in `e2e/shell` (`app.spec.ts`, `route-table.spec.ts`), the shell's unit tests (`web/src/shell`) and `server/src/sections/actions/test/api.test.ts`: titles use `@AC-F18-x.y`, and `e2e/shell/primitives.spec.ts` and `components.spec.ts` keep `@AC-F00-8.6`. One title is left in B's `e2e/shell/history.spec.ts` (`[AC-F18-4.1]`), which moves with T038. `check:ac` now counts these as proofs. (#282)

- [x] T027 `ac-proof.json` declaring the proof of every AC and SC above, `check:ac` green. **Done without a file**: `ac-proof.json` is for proofs that carry no tag (a `check` script, an integration run), and F18 has none; its unit proofs carry `@AC-F18-x.y` and count by themselves. This task tagged the last four unit tests in `web/src/shell` (`useDraft`) and `web/src/ui` (`ConfirmDialog`, `SyncNotice`, `Toast`). With T026 (#428), `check:ac` shows every F18 AC with a proof except AC-F18-1.2, 1.3, 1.4 (T004 to T006: review Back, the active-tab rule, multi-selection; F06 and F07) and AC-F18-5.1, 5.2 (T020, T021: the phone review); the format has no "pending" entry, so they stay unproven in the report until those tasks land. (#282)

- [x] T028 Retake the walkthrough visuals in `docs/visuals/F18-app-shell/` with `scripts/shoot-visuals.sh`; the extra phone, tablet and About shots are listed in the spec's Visuals; the epic's table still shows four (decision 9). (#282)

- [x] T029 Update `docs/architecture.md` for the shell's shortcut table, `ConfirmDialog`, `Toast` and `useDraft`. Done: the subsection "The shell's keys, confirmations, toasts and drafts" under the component view. (#282)

- [ ] T030 `/speckit-converge`: every AC proven, spec status updated, the owner asked to close the epic. (#282)

---

## Dependencies and order

- The shell's own work (T009 to T011 hooks and components, T012, T016 states, T017, T018, T024, T025, T026 to T029) does not wait for other features.
- T004 to T006, T020, T021 and the cell-hiding part of T015 wait for F02, F03, F05, F06, F07 and F08; each is proved by the PR that adds its screen (decision 1).
- T016's sync states wait for F01's state; the Synced chip is F01's component.
- T010 follows PR #214 (the Safari focus fix) for its WebKit proof.
- Story 8: T035 (the spike) first; T036, T037 then T038 to T040; T041 and T042 are independent and can go at any time; T043 to T045 follow T035 (done); T046 to T048 close it. T038's Focus part waits for F03's #680.

## Mapping to the existing sub-issues

| Issue | Tasks | Note |
|---|---|---|
| #124 | T001 to T007, T021 | AC-F18-1.1 to 1.4, 4.1, 4.2 |
| #125 | T008 to T011 | AC-F18-2.1, 2.2, 2.4 |
| #126 | T012, T013 | AC-F18-2.3, 3.1 |
| #127 | T014, T019, T022 | AC-F18-3.2 (and 3.7 in T019) |
| #128 | T016 | AC-F18-3.3, 3.4 (and 3.8) |
| #129 | T018 | AC-F18-2.3 (the issue is about wording) |
| #277 | T015 | AC-F18-3.5: resizable columns and table-column hiding; blocked by #40 |
| #278 | T017 | AC-F18-3.6: Undo toast |
| #279 | T020 | AC-F18-5.1: review on a phone; blocked by #4, #6, #7 |
| #280 | T023 | AC-F18-6.1, 6.2: About; closed with the #207 evidence |
| #281 | T024, T025, T031, T032 | AC-F18-7.1, 2.2, 2.3, 3.1: cross-browser; T024 done (#214) |
| #608 | T034 | AC-F18-3.5: resetting one divider keeps the other's width (bug) |
| #282 | T026 to T030, T033 | proofs declared, visuals retaken, docs updated |
| #679 (to sync) | T035 to T048 | AC-F18-8.1 to 8.15 (in the epic, D17): empty states, sample data, a lost session; `/speckit-github-sync` creates one sub-issue per task after the owner approves |
| #677 | T038 | bug: Focus and Team health say no source is connected when one is; the PR says `Closes #677` |
| #678 | T041, T042 | bug: a lost session; cookie name per port; the PRs say `Closes #678` |

---

## Phase 8: Convergence

`/speckit-converge` on 2026-12-16, run against `main` (the shell, #207, and the primitives) with a first WebKit run of the shell's specs (WebKit 27.2, the Desktop Safari device, all three viewports). Every existing task was checked, including those marked done (T001, T002, T008, T022 and T023: the routes, history, keys, reflow and About code, their unit and e2e tests, and the constitution's rules hold on Chromium). The gaps already tracked by a task: the confirmation dialog and the composer rule are missing (T010, T011); offline, rate-limited, partial and expired states and the Synced chip are missing (T016); Undo is missing (T017); review Back, the active-tab rule and multi-selection are missing (T004 to T006); the phone review is missing (T020); `docs/features/README.md` still said "once pulled" (fixed in this PR). Three findings are not tracked (the PO's answers to the open questions since changed how T031 reads):

- [x] T031 [US2] On WebKit the "Tab reaches every control in reading order" check fails: Safari's own Tab skips buttons unless the user enables it. The PO decided (decision 7) that the gap is fixed in the app: add a managed focus order (explicit `tabindex="0"` on controls Safari skips, proven in WebKit; if that is not enough, one keydown handler on `AppFrame` that steps through the tabbable controls in reading order, active only where the engine skips buttons, plan D10), then run the same check with the browser's own Tab in all three engines, per AC-F18-2.3 and AC-F18-7.1 (contradicts, MEDIUM). (#281) Merged in #286 (managed tab order); the check runs on all three engines.

- [x] T032 [US3] **Not reproduced in CI; a likely cause is fixed.** The Undo toast's axe test (T017) found `.ui-btn--bar` failing `color-contrast` in its hover state in the light theme, on Chromium too: the harness-only bar style kept the bar's light text while the default hover background is a light surface. Fixed in `web/src/shell/sample/sample.css` (`.ui-btn--bar:hover` uses `--bar-hover`). The original finding came from one local WebKit run, probably with the pointer resting on the button; the CI `browser (webkit)` job (a macOS runner) passes the `.ui-btn--bar` sheet-open axe test in the light and dark themes at all three viewports ([run 49935413111](https://github.com/wdonaldson/side-car/actions/runs/49935413111/job/153909591788): 286 passed, only the Tab-reach test failed, fixed by T031). Reopen it if CI ever shows the finding. Original finding: on WebKit the axe `color-contrast` check fails for `.ui-btn--bar` (the bottom bar's buttons) with the sheet open in the light theme, at every viewport; it passes on Chromium. Find which colour pair WebKit computes differently under the scrim and fix the token or the scrim, per AC-F18-3.1 (contradicts, MEDIUM). (#281)

- [x] T033 [US3] `web/src/shell/sample/QueueScreen.tsx` (a mock queue for the primitives gallery) duplicates what F02's Full queue will be and is not called for by this spec: keep it as the gallery's fixture with a reason, or remove it when F02's screen lands, per plan D6 (unrequested, LOW). **Decided: keep** (2026-12-16): it is the fixture of the primitives' AC-F00-8.6 proofs, dev-only, not what users see; F02's Full queue is built separately in `web/src/sections/ranking`. The reason is the header comment of `QueueScreen.tsx`, and `web/test/build-output.test.ts` now fails if any of the fixture's strings or styles appear in a production build (the existing check already kept `/__dev/primitives/` out). (#282)

- [x] T034 [US3] Resetting one pane divider also clears the other pane's saved width (bug, found by the agent review trial #583): in `web/src/ui/SplitView.tsx`, `reset` committed an empty set of widths, so a double-click or Home on the left divider forgot the right pane's width, and the reverse. It now resets only the divider used and keeps the other, with tests in `web/src/ui/SplitView.test.tsx`, per AC-F18-3.5. (#608)

---

## Phase 9: User Story 8 - Empty and no-data states, sample data, a lost session (P1, #679)

**Status**: planned and approved 2026-12-17 (D17 to D21, PR #681), nothing built. The ACs are in epic #123. Tasks end with `(#679)` until sync creates their sub-issues. Each build PR says `Closes #<its sub-issue>`, and T038 `Closes #677`, T041 and T042 `Closes #678`. Order: T035 first (it can change T043 to T045); T036 to T040 are the empty states and do not wait for the sample work; T041 and T042 are independent bug fixes and can go first; T043 to T046 are the sample data.

- [x] T035 [US8] **Spike, then report**: prove the sample world on two reads before anything else is built. **Done** (2026-12-17, accepted by the PO): the real queue, Focus and History routes answered from an in-memory database loaded from a synced pack, under a `/sample` prefix; the answers matched the real service PR for PR, the real database file was byte-identical and the mock's request count did not move. No read service needs a port: `serviceCompose` already takes a database handle. Six findings are carried into T039, T043, T044 and T045: mount `GET` handlers only (the sections' lists include writes), the `/sample` prefix (the web client's `baseUrl` is enough), rebase times by whole weeks, a per-table allow-list for the pack, rewrite `base_url` to a made-up host, and Team health in sample data waits for the metrics section. The spike's test is not merged; T044 writes the real one. Proves the premise of AC-F18-8.10 and 8.11. (#679)

- [x] T036 [US8] `GET /api/v1/data-state` in `sync` (`server/src/sections/sync`, `web/src/sections/sync`): the `DataState` schema in `packages/shared` (`phase`, `sources[]`, `openPrs`), the client method, the server function (precedence of plan D13, `null` for unknown), the live `invalidate` on the sync-status key, test-first on every combination of sources and credential states. Proves AC-F18-8.2, 8.3 and 8.6 at the unit level. **Built as:** `credential` is `ok | missing | refused | unknown` (an expired token reads as `refused`: the platform's 401 cannot tell them apart, and a credential no poll has used is `unknown`, never `ok`); `progress` is left out because no sync stores how far a first sync is (the first-sync state says which source is reading, not a count); `openPrs` is null until a source has synced well. `sources` lists the worst first. (#679)

- [x] T037 [US8] `NoData` in `web/src/ui` (and the `check:sample` message in `server/src/bin/build-sample-pack.ts`): the state table (plan D13), the wording table (a title, one line, one action; `count()` for plurals), `useDataState(api, live)`, loading until the state is known, an error with Try again when the read fails; a story for each state (no source, first sync, problem of each kind, synced and empty, filtered, planned, not enough history, read failed); unit tests; axe in both themes. Proves AC-F18-8.1, 8.4, 8.5 and 8.7 at the unit level. **Built as:** `web/src/ui/no-data.ts` (the wording table, pure), `NoData.tsx`, `useDataState.ts`; the gallery at `/__dev/primitives/?view=components` carries every state, so the existing axe run covers them in both themes. No screen calls it yet (T038). (#679)

- [ ] T038 [US8] Use it everywhere (the screens' folders: `web/src/sections/ranking`, `e2e/ranking`, `web/src/sections/activity`, `e2e/activity`, `web/src/sections/directory`, `e2e/directory`, `web/src/sections/sync`, `e2e/sync`): Focus, Full queue, History, Team health, the Identity panel and the PR panel call `NoData`; the hand-written sentences in `web/src/shell/app/Screens.tsx` and the screens go; each view's response adds its own facts (`total`, `filteredOut`, `openInSources`, `historyDays` and `neededDays`); the route table gains `status: 'planned'` for Focus until F03 mounts it; a unit test fails on any "no source" sentence outside `NoData`. **Fixes #677** (`Closes #677`). Blocked by T036 and T037 and, for Focus's own facts, by F03's #680 (merged first). Proofs `@AC-F18-8.2`, `@AC-F18-8.5`, `@AC-F18-8.7`, `@AC-F18-3.4`. **Built in steps, one PR per screen, each ticked here when it lands:** (1) the shell reads the data state once and gives every screen `NoDataFor` through a context (`web/src/ui/NoDataContext.tsx`); the shell's placeholders (Focus as planned, Team health) use it (this PR); (2) the Full queue (done: its facts come from what its response already has, the view's unfiltered count against the rows that matched, so no new field); (3) History (done); (4) the Identity panel and the unit test that fails on any "no source" sentence outside `NoData` (`web/src/ui/no-source-sentences.test.ts`; the Sources panel and About list what they read themselves and are named exceptions) (done); (5) Focus, with #668. The PR panel's "Select a pull request" is a selection prompt, not a data state, and stays as it is. Each screen's facts (`total`, `filteredOut`, `openInSources`) are added to its own response only where the view does not already have them. (#679)

- [ ] T039 [US8] Team health's "not enough data": the metrics section reports `historyDays` and `neededDays` (an unknown history is `null`, not 0), and `NoData` says "2 weeks of history; you have 1 day". Test-first on the metrics read. **Team health in sample data waits for this task and the metrics section's Team health route** (there is no such route in the shared API yet); until then sample Team health says it is not built, like the real one. Proof `@AC-F18-8.5`. (#679)

- [ ] T040 [US8] The states end to end, `e2e/sync/empty-states.spec.ts`: every state forced through the mocks (`empty-org`, `token-expired`, `rate-limited`, `offline`, a first sync that is slow), at 390, 768 and 1440 in both themes with axe, 44 px targets; a list that is empty while a source syncs, fails or is absent never reads as "nothing waiting". Proofs `@AC-F18-8.1` to `8.6`. (#679)

- [x] T041 [US8] A lost session (#678): the shared client turns any 401 into `ApiError(401, 'unauthorized')` before it reads the body and calls `onUnauthorized` once; the shell's `SessionLost` banner (no Try again), the screens keep what they drew, no per-panel error; the live channel stops on the hook and after two failed upgrades that `GET /version` shows to be a 401. Test-first in `packages/shared/src/client.test.ts` and `web/src/sections/sync/live.test.ts`; story for the banner. **`Closes #678` with T042.** Proof `@AC-F18-8.14`. **Built** (2026-12-17): `onUnauthorized` and the 401 read before the body in `packages/shared/src/client.ts` (also on the sample client); `web/src/ui/session.ts` (the session, shared by the shell and the live channel; `ErrorState` stays quiet once it is lost, so no per-panel error and no Try again); `web/src/shell/app/SessionLost.tsx` in the notice slot; `createBrowserLive` stops on the session and after two failed upgrades that `GET /version` shows to be a 401. Story `web/src/shell/SessionLost.stories.tsx`. (#679)

- [x] T042 [US8] The cookie per port (#678): `tokenCookieName(port)` in `@prdash/shared` replaces `TOKEN_COOKIE`; `installLaunchGuard` takes the port and sets and reads that name; `prdash open`, the launch-code tests and every test that sets the cookie use the function; `e2e/service/session-lost.spec.ts` restarts the service under an open page (one message, live channel stops) and runs two copies on two ports in one browser context (neither signs the other out). Proofs `@AC-F18-8.14`, `@AC-F18-8.15`. **Built:** the guard names the cookie from the port the request reached (the socket's, else the Host header's for an injected request), so it needs no port passed in and a test with port 0 still works; `server/test/session-cookie.test.ts`; every test that set the cookie uses `tokenCookieName`; `e2e/service/session-lost.spec.ts`. An existing session is signed out once by the rename: open the app again with `prdash open`. The cookie name in the API tests of other sections (test-only edits) touches `server/src/sections/actions`, `server/src/sections/activity` and `server/src/sections/ranking`. (#679)

- [x] T043 [US8] The sample pack: `server/src/bin/build-sample-pack.ts` (uses the mocks, dev tooling only; `npm run build:sample`), the committed `packs/sample-pack.json` (read like `packs/builtin.json` and copied into the release; `check:sample` rebuilds it and fails on drift or over 150 KB; `check:secrets` scans it; `server-production-never-imports-mocks` in the dependency rules and a release-bundle test keep the mocks out of the production path), a per-table dump over an allow-list (credentials, jobs, settings, Activity and events are never in it) with a test that fails when a migration adds a table that is on neither the allow-list nor a named exclusion list, `base_url` rewritten to a made-up host (`*.sample.invalid`) and the times inside JSON rewritten (about a dozen open PRs from both platforms covering each Focus reason and Critical, a few closed, two weeks of history; offsets, not dates; made-up names only; rebased by whole weeks when loaded), `npm run check:sample` (rebuild in memory, fail on a difference; the migrations load it), `check:secrets` and `check:budgets` entries, and the two production guards: a dependency-cruiser rule that nothing under `server/src` imports `mocks/*` or `@prdash/mock-*` except `src/bin/dev*.ts`, and a server-bundle test that finds no mock or scenario strings. Adds `check:sample` to `npm run ci`. Blocked by T035. Proof `check` for AC-F18-8.10, 8.11. (#679)

- [x] T044 [US8] The `sample` section (ADR-0024 accepted, `sections.json`, `docs/architecture.md` and `service`'s `dependsOn` updated, `check:sections` green): the in-memory world seeded from the pack with times moved to now by whole weeks, built by `serviceCompose` over `openMemoryStorage()`, **only the `GET` handlers** of the queue, Focus and History mounted under `/sample` (a test fails if a non-GET handler is ever mounted), `409 sample-data` for every other method and route, `409 sample-ended` when the real database has a source (the one real read), idle drop after ten minutes, logger `prdash:sample`. Integration test `never-real.test.ts`: a real data folder is byte-identical after a walk of every sample route and every write, and the mocks' request logs are empty. Blocked by T035, T043 Proofs `@AC-F18-8.11`, `@AC-F18-8.12`. (#679)

- [ ] T045 [US8] Sample data in the web: the choice in session storage (D18), the second `ApiClient` with `baseUrl: '/sample'` passed only to data screens (a data screen's `ScreenProps.api` is the sample client while it is on, with `ScreenProps.sample` carrying `on`, `enter` and `leave`; Settings, About and the bar always get the real client), "Try with sample data" in `NoData`'s no-source state only (in sample data the shell hands `NoData` the phase `sample`), `SampleBanner` in the shell's notice slot ("Leave sample data", "Connect a source"), the title prefix and the top-bar tag, platform links rendered and disabled, a leave on 409 `sample-ended` or when a source appears; stories for the banner. **Built with T044:** the choice, the client, `SampleBanner`, the title prefix, the blocked platform links and the leave on a source or on 409 `sample-ended` (`web/src/shell/app/sample-mode.ts`). **Built with T037:** the top-bar tag, and the "Try with sample data" button in `NoData` (the screen passes `canSample` and answers `try-sample` with `ScreenProps.sample.enter`). **Still waiting on T038:** a screen calling `NoData` at all. Proofs `@AC-F18-8.9`, `@AC-F18-8.10`, `@AC-F18-8.13`. (#679)

- [ ] T046 [US8] `e2e/sample/sample.spec.ts` and `e2e/sync/first-run.spec.ts` (and the dev server's sample part in `server/src/bin`, the pack builder in `server/src/bin`, and the shared `sampleDeps` in `server/src/service-handlers.ts`): the offer appears only with no source; every data screen carries the label at three viewports in both themes with axe (the route-table run once more with sample data on); nothing real is written and no host called; a source added in a second tab ends sample data at the next read with no sample row left; one click leaves; and the first-run path (clean folder, add a source through the mocks, watch the sync's progress, see the PRs, no wrong state at any step). Proofs `@AC-F18-8.8` to `8.13`, `SC-F18-4`. **Built** (`e2e/sample/sample.spec.ts`: 19 tests at three viewports; `e2e/sync/first-run.spec.ts`: offer, sample data, a source added in a second tab ends it, no "no source" afterwards). Each runs on a development server of its own (`playwright.config.ts`: ports +12 and +22) so no other spec's sources end sample data. Building it showed the sample opened on an empty "Waiting on me": the pack now builds who "me" is and two PRs ask the user for a review, one per platform. **Left:** the first-run walk does not yet watch the sync's progress (no sync stores one, T036 left `progress` out), the route-table run with sample data on, and Focus (nothing ships a `focus.*` criterion yet, so sample Focus is empty; it follows #668). (#679)

- [ ] T047 [US8] Docs and visuals: one shot per state in `docs/visuals/F18-app-shell/` (`scripts/shoot-visuals.sh`, with the walkthrough's deep links; sample data and lost session need their own fixtures), the spec's Visuals table, `docs/architecture.md` (the data state, the sample section), the README's first-run section (what "Try with sample data" is and is not), the glossary (Sample data, Data state), and `CONTRIBUTING.md`'s note that the mocks are dev only. (#679)

- [ ] T048 [US8] `/speckit-converge` for story 8: every AC proven, ADR-0024 Accepted, the epic's Execution block updated, the owner asked about #677, #678 and #679. (#679)

**Checkpoint**: on a clean folder, every screen says the true reason it is empty; with no source the app can be tried on sample data without touching anything real; a lost session says how to fix it, once.
