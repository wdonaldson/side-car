**Feature F18** · App shell: navigation, keyboard and accessibility · **Milestones:** M1 (navigation, keyboard, states), M2 (accessibility, widths) · **Priority:** P1

> **This epic is the source of truth for the feature's scope.** Its sub-issues are the outstanding work. Build it with spec-kit: `/speckit-github-pull 123` ([how](https://github.com/wdonaldson/side-car/blob/main/docs/development-model.md#from-epic-to-code-spec-kit)). Change scope here first; acceptance-criterion IDs never change meaning.

## Problem

The walkthrough's UX review (38 findings, 10 High) found that the app has no consistent way back: only review mode has a Back button; Settings and Team health are dead ends; leaving a review for Settings loses the review and any typed comment; the URL never changes, so browser Back leaves the app and nothing can be bookmarked. Keyboard handling sends the wrong action (Enter on a focused Cancel confirmed an approval), large parts can't be reached by Tab, contrast of secondary text is below AA, and below 1280 px the layout breaks. None of this belongs to one feature: it is the shell every feature lives in.

## User stories

- **US1 (P1)** As a user, wherever I go from a link (Settings, Team health, a review, a credential), I can get back to exactly where I was: same view, selection, PR, file, scroll and unsent text.
- **US2 (P1)** As a keyboard user, Enter and Esc do what the focused element and the current place say, never a hidden global action, and I can reach every control by Tab.
- **US3 (P1)** As any user, the app meets WCAG 2.2 AA in both themes and at supported widths, and I always know whether data is loading, stale, failed or rate-limited.
- **US5 (P1)** As a user on a phone or tablet, the app works there too: the layout is fluid from a 360 px phone to a wide monitor, and I can triage and read. Full review (commenting and approving) on a phone waits for a secure way to connect one. *(owner, 2026-12-17)*
- **US4 (P2)** As a user, I can bookmark or share a link to any screen, and browser Back and Forward work.
- **US6 (P1)** As a user or a lead introducing the app, I can read in the app what it is: a helper over GitHub and Azure DevOps, which stay the systems of record.

## Visuals

From the [walkthrough](https://github.com/wdonaldson/side-car/blob/main/docs/learn/README.md) (sample data). Each caption ends with the deep link to open in `docs/learn/review-queue.html`. Re-take with `scripts/shoot-visuals.sh docs/visuals/F18-app-shell`. The acceptance criteria win where a picture differs.

<table>
<tr><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F18-app-shell/settings-back.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F18-app-shell/settings-back.png" width="420"></a><br><sub>Settings opened from a link shows where Back goes; Esc does the same<br><code>#tab=settings&scope=global&stab=agent</code></sub></td><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F18-app-shell/health-back.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F18-app-shell/health-back.png" width="420"></a><br><sub>Team health has a header with Back<br><code>#tab=health</code></sub></td></tr>
<tr><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F18-app-shell/review-unviewed-group.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F18-app-shell/review-unviewed-group.png" width="420"></a><br><sub>Since your review: the file strip includes every file still to view (unchanged ones as a collapsed group), so it agrees with the approve count<br><code>#review=2</code></sub></td><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F18-app-shell/modal-approve-focus.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F18-app-shell/modal-approve-focus.png" width="420"></a><br><sub>Confirmation dialog: action-named button, focus on the primary, Esc or Cancel cancels<br><code>#review=2&viewall=1&modal=approve</code></sub></td></tr>
</table>

## Behaviour

- **Navigation stack.** Every navigation into Settings, Team health or a review pushes the current place (tab, mode, view, selection, checked set, Focus filter, PR, file, diff mode, scroll, drafts). Each of those screens shows "← Back to <place>" in its header. Back restores the place exactly.
- **Esc** closes the innermost thing first: menu, then modal, then composer (asks before discarding text), then goes Back. It never clears a multi-selection without saying so.
- **URL state.** The hash reflects the place (the deep-link vocabulary in `docs/learn/README.md`); navigation uses history push, so browser Back, Forward, reload and bookmarks work.
- **Keyboard model.** Single-key shortcuts act only when focus is not on an interactive element; Enter on a focused button or link activates that element. Modals: initial focus on the primary, focus trapped, Esc and Cancel cancel, focus returns to the opener, `role="dialog"`. A `?` overlay lists keys for the current screen. `/` focuses search.
- **Accessibility.** Every clickable is a button or link (or has the right role), reachable by Tab in reading order, with a visible focus ring. Toggles are `role="switch"`. Status never relies on colour alone. Text contrast ≥ 4.5:1 (secondary text included), targets ≥ 24 px.
- **Fluid, responsive design.** The layout is fluid from 360 px to wide monitors: CSS grid and flex, `clamp()` type and spacing, container queries for panels, no fixed column widths, and no horizontal page scroll (only inside long code lines).
  - Wide: three columns. Medium: the action column is a slide-over drawer. Narrow (phones): one column with push navigation (list → PR → review), Back in the header, a sticky bottom action bar, and bottom sheets for menus.
  - Phone specifics: Focus tiles as a scrollable chip row; the queue table as cards; review with a file drawer, unified diff and tap-to-comment, and the Viewed control on every file; Settings scope as a picker; tabs in a menu or bottom bar.
  - Touch targets ≥ 44 px on touch layouts; safe-area insets; `prefers-reduced-motion` respected.
- **System states.** Every list and panel has loading, empty (with what caused it and a way out), error, offline, rate-limited, partially synced and expired-credential states. "Synced 40s ago" is live and clickable to sync now.
- **Undo.** Reversible actions (snooze, hide, reassign, close from list, local settings actions) offer Undo in the toast for 6 s; irreversible ones confirm first.

## Acceptance criteria

### US1 Way back
- [ ] **AC-F18-1.1** **Given** any link that opens Settings, Team health or a review, **when** the user presses "← Back" or Esc there, **then** they return to the same tab, view, selection, Focus filter and scroll.
- [ ] **AC-F18-1.2** **Given** a review with a typed comment, **when** the user opens Repo settings and comes back, **then** the review, file, diff mode and the typed text are restored.
- [ ] **AC-F18-1.3** **Given** review mode, **when** the user clicks the active top tab, **then** the review closes to that tab.
- [ ] **AC-F18-1.4** **Given** a multi-selection in the Full queue, **when** the user opens a review and comes back, **then** the selection is restored.

### US2 Keyboard
- [ ] **AC-F18-2.1** **Given** focus on a button or link, **when** Enter is pressed, **then** that element activates and no global shortcut fires.
- [ ] **AC-F18-2.2** **Given** a confirmation dialog, **when** it opens, **then** focus is on the primary, Tab stays inside, Esc or Cancel+Enter cancels, and focus returns to the opener.
- [ ] **AC-F18-2.3** **Given** any screen, **when** navigated with Tab only, **then** every action available by mouse is reachable and shows a focus ring.
- [ ] **AC-F18-2.4** **Given** a composer with text, **when** Esc is pressed, **then** the user is asked before the text is discarded.

### US3 Accessible, responsive, honest
- [ ] **AC-F18-3.1** **Given** both themes, **when** the automated accessibility check (axe) and the contrast check run on every screen, **then** there are no AA violations.
- [ ] **AC-F18-3.2** **Given** widths 1920, 1440, 1024, 768, 390 and 360 px, **when** each main screen renders, **then** nothing overlaps, the page never scrolls sideways, and every action is reachable.
- [ ] **AC-F18-3.3** **Given** a sync in progress, a failed sync, a rate limit or an expired credential, **when** the user looks at any list, **then** its state is shown with what to do.
- [ ] **AC-F18-3.4** **Given** an empty view, **when** shown, **then** it names the view or filter that caused it and offers a way out.
- [ ] **AC-F18-3.5** **Given** the Full queue or a review at 1280 px or wider, **when** the user drags a column divider (or focuses it and presses ← or →), **then** that column resizes, the middle column reflows and hides lower-priority table columns as it narrows (never below 360 px), the widths are kept per layout across reloads, and double-click or Home resets them. From 768 to 1279 px only the left divider shows; phones have none.
- [ ] **AC-F18-3.6** **Given** a reversible action (snooze, hide, reassign, close from the list, a local settings action), **when** it is done, **then** a toast offers Undo for 6 seconds (paused while it has focus or the pointer, announced politely, dismissed by Esc, one at a time), and Undo restores the previous state. *(added 2026-12-16 from the spec-kit pull; PO)*
- [ ] **AC-F18-3.7** **Given** the user's system asks for reduced motion (`prefers-reduced-motion`), **when** any screen, drawer, sheet or toast opens or closes, **then** it does so without animation. *(added 2026-12-16 from the spec-kit pull; PO)*
- [ ] **AC-F18-3.8** **Given** the app is offline or only partially synced, **when** the user looks at any list or panel, **then** the state is shown with what is missing and what to do, and what is already cached stays readable. *(added 2026-12-16 from the spec-kit pull; PO)*

### US4 Links and history
- [ ] **AC-F18-4.1** **Given** any place in the app, **when** the user reloads or opens a copied link, **then** the same place opens.
- [ ] **AC-F18-4.2** **Given** a sequence of navigations, **when** the user presses browser Back and Forward, **then** the app moves through them without leaving.

### US5 Phones and tablets
- [ ] **AC-F18-5.1** **Given** a 390 px phone, **when** the user opens Focus and a PR, **then** they can triage and read its details, using touch targets of at least 44 px. *(owner, 2026-12-17: full review on a phone is out of scope until there is a secure way to connect one)*
- [ ] **AC-F18-5.2** **Given** a phone, **when** the user goes from list to PR to review, **then** the header's Back and the browser's Back return them step by step.
- [ ] **AC-F18-5.3** **Given** any width from 360 to 1920 px, **when** the window is resized, **then** the layout reflows without a reload and keeps the current place.

### US6 About (owner's decision, 2026-12-16)
- [ ] **AC-F18-6.1** **Given** any screen, **when** the user opens About (from the menu, and from Settings), **then** it says the app is a helper tool: the repositories and their platforms (GitHub, Azure DevOps) are the systems of record; the app does not replace them but provides a harness to manage the load of many systems, projects and repos; actions are posted to the platform under the user's own account only on a click; the platform's policies decide; local data is a working copy. The wording matches the README section "What this tool is, and what it is not".
- [ ] **AC-F18-6.2** **Given** About, **when** shown, **then** it also lists the version, the data folder, the connected sources and engines (no secrets), the licence and links to the README and onboarding guide, and works at phone, tablet and desktop.

**US7 Browsers** (owner's CI decision, 2026-12-16: Chromium, Firefox and WebKit)
- [ ] **AC-F18-7.1** **Given** the app, **when** the shell's proof suites run in Chromium, **then** all pass, and in Firefox and WebKit at the cross-browser pass (#442) *(owner, 2026-12-17)*; and Safari's Tab gap (Tab skipping buttons unless the user changes a Safari setting) is fixed in the app by a managed focus order, not left to the browser. *(added 2026-12-16 from the spec-kit pull; PO)*

## Edge cases

- The place you return to no longer exists (PR merged meanwhile): return to its list with a note.
- A deep link to a PR you can't see: say so and open Focus.

## Platform notes

Not platform-specific.

## Success measures

- **SC-F18-1** Zero "no way back" screens in the e2e navigation suite.
- **SC-F18-2** Zero axe AA violations on every screen in both themes.
- **SC-F18-3** The shell's proof suites pass on Chromium, and on Firefox and WebKit at the cross-browser pass (#442). *(added 2026-12-16; amended by the owner 2026-12-17)*

## Out of scope

Full review on a phone (until there is a secure way to connect one); native mobile apps; screen-reader optimisation beyond AA (later).

## Open questions

- ~~Minimum supported width~~ Decided by the owner (2026-12-16): fluid and responsive down to 360 px phones. Full review on a phone was dropped on 2026-12-17 until there is a secure way to connect one.

## Slices

The sub-issues of this epic deliver it; each names the acceptance criteria it covers. The owner closes the epic when every sub-issue is closed and converge reports Converged.

## Execution (spec-kit)

<!-- speckit:execution:start -->
- Spec: [spec.md](https://github.com/wdonaldson/side-car/blob/main/specs/018-app-shell-navigation-keyboard-and-access/spec.md) · Plan: [plan.md](https://github.com/wdonaldson/side-car/blob/main/specs/018-app-shell-navigation-keyboard-and-access/plan.md) · Data model: [data-model.md](https://github.com/wdonaldson/side-car/blob/main/specs/018-app-shell-navigation-keyboard-and-access/data-model.md) · Tasks: [tasks.md](https://github.com/wdonaldson/side-car/blob/main/specs/018-app-shell-navigation-keyboard-and-access/tasks.md)
- Pulled and planned 2026-12-16 (PR #248, merged); tasks synced to issues the same day.
- Tasks: 33 in 8 phases, mapped to 12 sub-issues (#124 to #129, #277 to #282). Tasks done 6 (T001, T002, T008, T022, T023, T024; most of the shell is built), issues closed 1 (#280, About, closed with the #207 evidence), open 11, bugs open 0.
- Analyze: no CRITICAL findings (re-run after the PO's answers and the epic re-pull).
- Converge: first run 2026-12-16 against main plus a WebKit run; three findings added as T031 to T033 (Safari Tab, WebKit contrast, a dev-only sample). Not Converged: most ACs wait on other features' screens (F06, F07, F08, F03, F05).
- Scope drift: the epic's Visuals table lists four shots; the spec also lists the phone, tablet and About shots (PO decision 9). Decisions applied: ACs that need other features' screens stay F18's, blocked; 44 px targets on every layout; AC-F18-3.5 applies to F02's rows; Safari's Tab gap fixed in the app.
<!-- speckit:execution:end -->






