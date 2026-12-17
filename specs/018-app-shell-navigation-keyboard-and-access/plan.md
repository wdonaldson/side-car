# Implementation Plan: F18 App shell: navigation, keyboard and accessibility

**Branch**: `f18-app-shell` | **Date**: 2026-12-16 | **Spec**: [spec.md](spec.md) | **Epic**: [#123](https://github.com/wdonaldson/side-car/issues/123)

**Input**: [spec.md](spec.md), the F00 foundation as built on `main` (tokens, primitives, mock platforms, Storybook), the UX review ([docs/reviews/2026-12-ux-walkthrough.md](../../docs/reviews/2026-12-ux-walkthrough.md)), ADRs [0007](../../docs/adr/0007-sections-and-dependency-rule.md), [0018](../../docs/adr/0018-testing-by-section-and-ac-traceability.md), [0022](../../docs/adr/0022-mock-platforms-engine-and-storybook.md) and the constitution's principle XII.

**Status**: the PO's answers to the ten open questions (PR #248) are applied. Nothing here is a sub-issue yet. Most of the shell is already built; the plan records it, and plans what is left.

## Summary

F18 is the frame every screen sits in. It has three layers, built bottom up, and **the first two are done**:

1. **Primitives** (F00 T059, merged): `AppFrame` (skip link, main region, layout mode), `SplitView` (three columns, resizable dividers, a drawer on a tablet, panes on a phone), `Sheet` (bottom sheet or side panel, focus trap), `CardList` (a keyboard-navigable listbox), `Menu`, `Popover`, `Tooltip`, `Toggle` (`role="switch"`), `Button`, `Tag`, `Icon`, loading, empty and error states, and the tokens. Proven at 390, 768 and 1440 with axe in both themes.
2. **The shell** (merged in #207, with `Refs #123`): the top bar (navigation, search, theme, About, Settings), the bottom bar on a phone, hash routes with history push, "← Back to <place>" for Settings, Team health and About, the key model (`/`, `?`, Esc order, Enter), the keys list, About, and the version and database information.
3. **What is left**: the confirmation dialog and the composer's Esc rule, the system states beyond loading, empty and error (offline, rate-limited, partial, expired credential, the Synced chip), the Undo toast, the review-related Back behaviour, phone review, consistent names, the F02 row-cell hiding, and the cross-browser work (a managed focus order for Safari's Tab, the WebKit contrast finding, the three-engine matrix).

The remaining F18 ACs mostly need screens other features build (the review, composers, multi-selection, the Synced chip). The plan therefore builds the shell's side of each, with a stand-in screen where needed, and leaves the proof that needs the real screen blocked on its feature.

## What already exists (honest map)

| Piece | State | Where | Task |
|---|---|---|---|
| Primitives, tokens, stories, three-viewport proofs | merged (F00 T059, #148) | `web/src/shell`, `web/src/theme` | (F00) |
| Hash routes: parse, format, canonical empty address, unknown tab opens Focus | merged (#207) | `web/src/shell/app/routes.ts`, `useRoute.ts` | T001 |
| History push, Back and Forward, focus to the heading, page title | merged (#207) | `useRoute.ts`, `Shell.tsx` | T002 |
| "← Back to <place>", Esc back, scroll restored, for Settings, Team health, About | merged (#207) | `ScreenHeader.tsx`, `useRoute.ts` | T003 (partial) |
| Key model: shortcuts only off interactive elements, Enter activates the element, `/`, `?`, Esc ladder (search, keys list, back) | merged (#207) | `keys.ts`, `Shortcuts.tsx`, `Shell.tsx` | T008, T009 (partial) |
| Resizable columns: drag, arrows, Home, double-click, per-layout persistence, medium left divider only, none on phones | merged (F00 T059) | `SplitView.tsx`, `split-*.ts` | T015 (partial) |
| Loading, empty, error primitives; empty states name their cause | merged | `states.tsx`, `Screens.tsx` | T016 (partial) |
| Shell screens at 1920, 1440, 1024, 768, 390, 360: no overlap, no sideways scroll; reflow keeps the place | merged (#207) | `e2e/shell/app.spec.ts` | T014, T022 |
| axe in both themes for the shell's screens and the primitives | merged | `e2e/shell/*.spec.ts` | T012 (partial) |
| About: statement, version, data folder, sources, engines, licence, links; three widths | merged (#207) | `AboutScreen.tsx`, `InstallInfo.tsx` | T023 |
| Safari focus return in Sheet and SplitView | open PR #214 (Refs #148) | `focus.ts` | T024 |
| A queue sample for the primitives gallery | merged, dev only | `web/src/shell/sample/QueueScreen.tsx` | T033 (review) |

Tests title their AC as `[AC-F18-x.y]` because this spec was not merged. T026 retags them `@AC-F18-x.y`.

## Technical Context

**Language/Version**: TypeScript 5.x strict on React 19, Vite; Node 22 for the service that serves it.

**Primary Dependencies**: none beyond the web's current set (`web` may import only `@prdash/shared`). Playwright and `@axe-core/playwright` for proofs (already used).

**Storage**: none on the server; client state only ([data-model.md](data-model.md)).

**Testing**: Vitest (jsdom) for the pure model (routes, keys, layout mode, split math, focus helpers) and the component tests; Storybook story tests for every state; Playwright at 390, 768 and 1440 (and the six widths for AC-F18-3.2) with axe in both themes; the browser matrix job (#205: Chromium, Firefox, WebKit).

**Performance Goals**: no layout shift on route change; the view re-renders without losing focus or scroll on resize (AC-F18-5.3).

**Constraints**: no fixed widths or literal colours outside tokens (`check:styles`); web imports only `@prdash/shared`; no telemetry; no secret in the address.

**Scale/Scope**: six places today; each feature adds its screens to the same route table.

## Constitution Check

*Gate before Phase 0; re-checked after Phase 1. Result: **pass**; the open questions were answered by the PO and are recorded in the spec's Decisions.*

| Principle | Status | How |
|---|---|---|
| I | Pass | the confirmation dialog has its focus on the primary and cancels on Esc; the shell never approves |
| II | N/A | no AI output |
| III | Pass | AC ids and wording are the epic's; the four ACs added on 2026-12-16 (3.6, 3.7, 3.8, 7.1) are the epic's own after the re-pull |
| IV | Pass | no write path in the shell; Undo and confirmation belong to the actions that use them |
| V | Pass | the hash carries places only; service text is rendered as text; About shows no secret |
| VI | Pass | neutral vocabulary; both platforms' fixtures in every screen proof |
| VII | Pass | one route table, one shortcut table, three layout modes |
| VIII | Pass | every state is a state with a way out; Undo before confirmation for reversible actions |
| IX | Pass | every AC has a proof below |
| X, XI | Pass | the `shell` section has its namespace and suites |
| XII | Pass | this feature implements it |

## Project Structure

### Documentation (this feature)

```text
specs/018-app-shell-navigation-keyboard-and-access/
  github/        snapshot of epic #123 and its sub-issues (pulled, never edited by hand)
  spec.md        the epic's ACs, constitution check, backlog, open questions
  plan.md        this file
  data-model.md  the place and address, per-entry state, drafts, persisted preferences
  tasks.md       tasks mapped to the sub-issues and to what is already built
```

### Source code

```text
web/src/shell/                  primitives (done): AppFrame, SplitView, Sheet, CardList, Menu, Popover, Tooltip, Toggle, Button, Tag, Icon, states, focus, layout-mode
web/src/shell/app/              the shell: routes, useRoute, keys, Shortcuts, TopBar, ScreenHeader, Screens (placeholders), About, History (F02)
web/src/shell/                  to add: ConfirmDialog, Toast (Undo), useDraft, SyncState surface, key table
e2e/shell/                      Playwright (app, components, primitives, smoke), three viewports
```

`sections.json` declares `shell` (tier web; depends on `theming` and `shared`). Screens other features add live in those sections' web folders and register with the shell's route table (see F02 plan, D12).

## Design decisions

Each is a proposal the owner can change; none contradicts an accepted ADR.

### D1. The address is the place; refinements replace, navigations push

Built. `parsePlace` and `formatPlace` are a pure pair; `go(place, { replace })` pushes unless told otherwise, and a refinement within a screen (a filter, a selection beside the list) replaces so Back leaves the screen. Focus moves to the heading only on a navigation to another place. Kept as is.

### D2. Back is the browser's history plus a "came from" counter

"← Back to <place>" is the browser's Back when the previous entry is inside the app, and a go-to-Focus when the screen was opened from a link with nothing before it. Scroll is kept in memory per entry and restored by Back (a reload loses scroll: decision 4). Tab, view, selection and filters ride in the address, which is what makes reload and Back agree. Review state (file, diff mode, typed text) is owned by F06 and F07 through `useDraft` and the address; the shell supplies the mechanism (D8).

### D3. Keys are a pure function over the event and the target

`keyAction(event, target)` decides: nothing when focus is on an interactive element (`INTERACTIVE` selector), the element's own activation for Enter, otherwise a shell action. Screens add rows to one shortcut table that feeds the `?` list and the footer hints (F02 T018 builds the queue's rows). Built (T009): `shortcut-table.ts`, `Shortcuts.tsx`.

### D4. Esc is a ladder

Innermost first: a menu, then a modal, then a composer (asking before discarding text), then Back. The shell owns the ladder; each layer registers itself while open. Built (T009, T010) for the menu, the modal, the keys list, the search text, a composer layer and a multi-selection; the composer's own ask comes with T011.

### D5. One confirmation dialog, built on `Sheet`

`ConfirmDialog` is a `Sheet` with `role="dialog"`, an action-named primary button that takes initial focus, a Cancel button, and the rules of AC-F18-2.2 (Tab trapped, Esc cancels, "Cancel focused then Enter" cancels because Enter activates the focused element, focus returns to the opener). Approval, merge and delete confirmations use it. *Rejected*: `window.confirm` (not stylable, not testable); a per-feature dialog (three behaviours).

### D6. Layout is three modes from two breakpoints

Narrow below 768, medium to 1279, wide from 1280 (`BREAKPOINTS`). Every screen renders from `useLayoutMode()` and the shared primitives; no screen sets a fixed width (`check:styles`). Wide is three columns, medium is two plus a drawer, narrow is one pane at a time with push navigation. Done.

### D7. System states are one small vocabulary

Loading, empty (with the cause and a way out), error (with retry), offline, rate-limited, partially synced and expired credential are variants of the same two primitives (`EmptyState`, `ErrorState`) plus a `SyncState` value from F01 that every list reads. The Synced chip is F01's component in the shell's top bar; "Synced 40s ago" is live and clicks to sync now. Loading, empty and error are built, and `SyncNotice` shows the other states from a `kind` that F01 maps its state onto (T016); the Synced chip waits for F01.

### D8. Drafts are held by their owner, restored by the place

`useDraft(key)` keeps typed text in memory keyed by place and anchor, warns before discarding it (AC-F18-2.4) and gives it back when the place is restored (AC-F18-1.2). Not persisted (ADR-0004: nothing leaves without a click; a draft is local and short-lived). Built when F06 and F07 have composers; the hook itself is T011.

### D9. Undo is a toast with a 6 second life

`Toast` with an Undo button, 6 seconds, paused while it has focus or the pointer, announced politely, dismissed by Esc; one at a time. Reversible actions call it instead of confirming; irreversible ones use D5. New primitive (T017); AC-F18-3.6 (decision 5).

### D10. Cross-browser: Chromium, Firefox and WebKit, and Safari's Tab fixed in the app

The PO decided (decision 7) that the shell is supported and proven in Chromium, Firefox and WebKit (AC-F18-7.1), and that Safari's Tab gap is fixed in the app, not left to the browser. A click on a button does not focus it in Safari (handled in PR #214: the last pressed control stands in for the opener, and `Sheet` steps focus itself). Safari's own Tab also skips buttons unless the user turns that on. The managed focus order (T031) closes it: first try giving every control an explicit `tabindex="0"` where it is not already a link or form field (Safari reaches elements that carry the attribute), proven with a WebKit run; if WebKit still skips them, a single keydown handler on `AppFrame` steps focus through the tabbable controls in reading order, active only where the engine skips buttons (detected by behaviour, not by user agent). Either way AC-F18-2.3 is proved with the browser's own Tab in all three engines, with no Safari setting needed from the user.

### D11. Proof: shell-level run over every registered place

AC-F18-3.1 and 3.2 say "every screen". Each screen's PR proves its own at the three viewports; the shell adds one spec that iterates the route table at the six widths in both themes with axe, so a new place that forgets is caught (decision 8, the intended reading).

### D12. Table-column hiding is a priority on the cell

F02's row declares each cell with a priority: title, status and AI state never hide; labels, then size, then age hide in that order as the middle column narrows (measured by a container query on the column, never by the viewport). On a phone the same cells render as a card. `SplitView` already sizes the middle column; F02's row reads it (T015). This is decision 3.

## Phases and order

```text
done      T001, T002, T008, T022, T023   routes, history, keys, reflow, About
Phase 1   Way back        T003-T007         Back with selection and filters, review Back, active tab, multi-selection, missing places
Phase 2   Keyboard        T009-T011         key table and Esc ladder, ConfirmDialog, composer Esc and useDraft
Phase 3   A11y, states    T012-T019         the route-table run (axe, widths), Tab reach, columns, system states, Undo, names, phone action bar
Phase 4   Phones          T020, T021        phone review, step-by-step Back
Phase 5   Browsers        T024, T025        Safari focus (PR #214), the browser matrix
Phase 6   Polish          T026-T030         retag, proofs, visuals, docs, converge
Converge  T031-T033       gaps found against `main` (Safari managed focus order, WebKit contrast, a dev-only sample)
```

Most of Phases 1, 3 and 4 are blocked on other features' screens (F02 queue, F03 Focus, F06 review, F07 composers, F08 selection, F05 actions, F01 sync state). The shell's own parts (T009 to T011, T016, T017, T018, T024, T025, T026) are not.

## Proof for every AC

`ac-proof.json` for this feature is added by T027, when the tests exist (`check:ac` fails a declaration that points at nothing). Planned proofs, by kind:

| AC | Proof | Where |
|---|---|---|
| 1.1 | e2e (Settings, Team health, About: Back and Esc return to tab, search, selection, filter and scroll) | `e2e/shell/app.spec.ts` (today `[AC-F18-1.1]`); extended when the queue and review exist |
| 1.2 | e2e (review, file, diff mode and typed text restored after Repo settings) | `e2e/review/…`, with F06 and F07 |
| 1.3 | e2e (the active top tab closes the review) | `e2e/review/…`, with F06 |
| 1.4 | e2e (multi-selection restored after a review) | `e2e/ranking/…`, with F08 |
| 2.1 | unit (`keyAction`) and e2e (Enter on a focused button or link) | `web/src/shell/app/keys.test.ts`; `e2e/shell/app.spec.ts` |
| 2.2 | e2e (confirmation dialog focus, trap, Esc, Cancel+Enter, return) at three viewports | `e2e/shell/confirm.spec.ts` |
| 2.3 | e2e (Tab through every screen, a focus ring on each stop) | `e2e/shell/app.spec.ts` |
| 2.4 | e2e (Esc in a composer with text asks) | `e2e/review/…`, with F07 |
| 3.1 | e2e (axe and contrast, both themes, every registered place) | `e2e/shell/a11y.spec.ts` |
| 3.2 | e2e (six widths, every registered place) | `e2e/shell/app.spec.ts` |
| 3.3 | e2e (each state forced through the mocks: syncing, failed, rate-limited, expired) | `e2e/shell/states.spec.ts` |
| 3.4 | e2e (each empty view names its cause) | `e2e/shell/app.spec.ts` |
| 3.5 | e2e (drag, arrows, reflow, per-layout persistence, reset; medium left divider only; none on phones) | `e2e/shell/primitives.spec.ts` (today `@AC-F00-8.6`); the cell hiding order (labels, size, age; never title, status, AI state) and cards on a phone in `e2e/ranking/` with F02 |
| 3.6 | unit (timer, pause, one at a time) and e2e (Undo restores; Esc dismisses; polite announcement) | `web/src/shell/Toast.test.ts`; `e2e/shell/toast.spec.ts` |
| 3.7 | e2e (`reducedMotion: 'reduce'`: drawer, sheet and toast do not animate) | `e2e/shell/motion.spec.ts` |
| 3.8 | e2e (offline and partially synced forced through the mocks; cached rows stay readable) | `e2e/shell/states.spec.ts` |
| 7.1 | the CI matrix (Chromium, Firefox, WebKit) running every `e2e/shell` spec, plus a Tab-reach spec that passes in WebKit with the browser's own Tab | `e2e/shell/`, CI (#205) |
| 4.1, 4.2 | e2e (reload, copied link, Back and Forward) | `e2e/shell/app.spec.ts` |
| 5.1 | e2e at 390 (Focus, PR, review: triage, read, comment, approve after viewing every file) | `e2e/review/…`, with F03, F06 |
| 5.2 | e2e at 390 (header Back and browser Back step by step) | `e2e/shell/app.spec.ts`, with the screens |
| 5.3 | e2e (resize keeps the place) | `e2e/shell/app.spec.ts` |
| 6.1, 6.2 | e2e at three viewports and unit | `e2e/shell/app.spec.ts` |
| SC-F18-1, SC-F18-2, SC-F18-3 | the navigation suite, the axe run and the browser matrix | `e2e/shell/`, CI |

## Risks

| Risk | Mitigation |
|---|---|
| Many ACs wait on other features' screens, so F18 can look unfinished long after the shell is | the plan says so per task; a blocked AC is proved by the PR that adds its screen (decision 1) |
| Safari behaves differently on focus and Tab | PR #214; the browser matrix (#205) runs the shell's specs on three engines |
| Each screen proves its own axe, so a screen that forgets goes unnoticed | the shell-level run over the route table (D11) |
| A placeholder screen's copy is tested as if final (the empty Full queue) | those tests change with the screen that replaces them (F02) |
| Consistent names (#129) is wording | settled in the issue against the walkthrough's labels (decision 10); no separate list exists |

## Complexity Tracking

| Item | Why | Simpler alternative rejected because |
|---|---|---|
| Hash plus in-memory scroll (D2) | reload and Back agree on the place; scroll is cheap and session-only | storing scroll in the address makes links noisy |
| One `ConfirmDialog` (D5) | one focus and Esc behaviour for every confirmation | per-feature dialogs drift |
| A shell-level run over every place (D11) | catches a screen that forgets axe or a width | trusting each PR to remember |
