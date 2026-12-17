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
- **[Story]**: US1 way back, US2 keyboard, US3 accessible and responsive, US4 links, US5 phones, US6 About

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

---

## Phase 8: Convergence

`/speckit-converge` on 2026-12-16, run against `main` (the shell, #207, and the primitives) with a first WebKit run of the shell's specs (WebKit 27.2, the Desktop Safari device, all three viewports). Every existing task was checked, including those marked done (T001, T002, T008, T022 and T023: the routes, history, keys, reflow and About code, their unit and e2e tests, and the constitution's rules hold on Chromium). The gaps already tracked by a task: the confirmation dialog and the composer rule are missing (T010, T011); offline, rate-limited, partial and expired states and the Synced chip are missing (T016); Undo is missing (T017); review Back, the active-tab rule and multi-selection are missing (T004 to T006); the phone review is missing (T020); `docs/features/README.md` still said "once pulled" (fixed in this PR). Three findings are not tracked (the PO's answers to the open questions since changed how T031 reads):

- [x] T031 [US2] On WebKit the "Tab reaches every control in reading order" check fails: Safari's own Tab skips buttons unless the user enables it. The PO decided (decision 7) that the gap is fixed in the app: add a managed focus order (explicit `tabindex="0"` on controls Safari skips, proven in WebKit; if that is not enough, one keydown handler on `AppFrame` that steps through the tabbable controls in reading order, active only where the engine skips buttons, plan D10), then run the same check with the browser's own Tab in all three engines, per AC-F18-2.3 and AC-F18-7.1 (contradicts, MEDIUM). (#281) Merged in #286 (managed tab order); the check runs on all three engines.
- [x] T032 [US3] **Not reproduced in CI; a likely cause is fixed.** The Undo toast's axe test (T017) found `.ui-btn--bar` failing `color-contrast` in its hover state in the light theme, on Chromium too: the harness-only bar style kept the bar's light text while the default hover background is a light surface. Fixed in `web/src/shell/sample/sample.css` (`.ui-btn--bar:hover` uses `--bar-hover`). The original finding came from one local WebKit run, probably with the pointer resting on the button; the CI `browser (webkit)` job (a macOS runner) passes the `.ui-btn--bar` sheet-open axe test in the light and dark themes at all three viewports ([run 49935413111](https://github.com/wdonaldson/side-car/actions/runs/49935413111/job/153909591788): 286 passed, only the Tab-reach test failed, fixed by T031). Reopen it if CI ever shows the finding. Original finding: on WebKit the axe `color-contrast` check fails for `.ui-btn--bar` (the bottom bar's buttons) with the sheet open in the light theme, at every viewport; it passes on Chromium. Find which colour pair WebKit computes differently under the scrim and fix the token or the scrim, per AC-F18-3.1 (contradicts, MEDIUM). (#281)
- [x] T033 [US3] `web/src/shell/sample/QueueScreen.tsx` (a mock queue for the primitives gallery) duplicates what F02's Full queue will be and is not called for by this spec: keep it as the gallery's fixture with a reason, or remove it when F02's screen lands, per plan D6 (unrequested, LOW). **Decided: keep** (2026-12-16): it is the fixture of the primitives' AC-F00-8.6 proofs, dev-only, not what users see; F02's Full queue is built separately in `web/src/sections/ranking`. The reason is the header comment of `QueueScreen.tsx`, and `web/test/build-output.test.ts` now fails if any of the fixture's strings or styles appear in a production build (the existing check already kept `/__dev/primitives/` out). (#282)
- [x] T034 [US3] Resetting one pane divider also clears the other pane's saved width (bug, found by the agent review trial #583): in `web/src/ui/SplitView.tsx`, `reset` committed an empty set of widths, so a double-click or Home on the left divider forgot the right pane's width, and the reverse. It now resets only the divider used and keeps the other, with tests in `web/src/ui/SplitView.test.tsx`, per AC-F18-3.5. (#608)
