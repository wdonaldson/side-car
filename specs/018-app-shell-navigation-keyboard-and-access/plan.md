# Implementation Plan: F18 App shell: navigation, keyboard and accessibility

**Branch**: `f18-app-shell` | **Date**: 2026-12-16 | **Spec**: [spec.md](spec.md) | **Epic**: [#123](https://github.com/wdonaldson/side-car/issues/123)

**Input**: [spec.md](spec.md), the F00 foundation as built on `main` (tokens, primitives, mock platforms, Storybook), the UX review ([docs/reviews/2026-12-ux-walkthrough.md](../../docs/reviews/2026-12-ux-walkthrough.md)), ADRs [0007](../../docs/adr/0007-sections-and-dependency-rule.md), [0018](../../docs/adr/0018-testing-by-section-and-ac-traceability.md), [0022](../../docs/adr/0022-mock-platforms-engine-and-storybook.md) and the constitution's principle XII.

**Status**: the PO's answers to the ten open questions (PR #248) are applied. Most of the shell is already built; the plan records it, and plans what is left. **User story 8 (#679: empty and no-data states, sample data, a lost session) was planned on 2026-12-17; decisions D13 to D16 below are its design, and the PO's decisions D17 to D21 (all as recommended) are in the spec. Nothing of story 8 is built.**

## Summary

F18 is the frame every screen sits in. It has three layers, built bottom up, and **the first two are done**:

1. **Primitives** (F00 T059, merged): `AppFrame` (skip link, main region, layout mode), `SplitView` (three columns, resizable dividers, a drawer on a tablet, panes on a phone), `Sheet` (bottom sheet or side panel, focus trap), `CardList` (a keyboard-navigable listbox), `Menu`, `Popover`, `Tooltip`, `Toggle` (`role="switch"`), `Button`, `Tag`, `Icon`, loading, empty and error states, and the tokens. Proven at 390, 768 and 1440 with axe in both themes.
2. **The shell** (merged in #207, with `Refs #123`): the top bar (navigation, search, theme, About, Settings), the bottom bar on a phone, hash routes with history push, "← Back to <place>" for Settings, Team health and About, the key model (`/`, `?`, Esc order, Enter), the keys list, About, and the version and database information.
3. **What is left**: the confirmation dialog and the composer's Esc rule, the system states beyond loading, empty and error (offline, rate-limited, partial, expired credential, the Synced chip), the Undo toast, the review-related Back behaviour, phone review, consistent names, the F02 row-cell hiding, and the cross-browser work (a managed focus order for Safari's Tab, the WebKit contrast finding, the three-engine matrix).

Story 8 adds a fourth layer, **what a screen says when it has no data**: one server read for the state, one shared component, a served sample world and a session-lost path (D13 to D16, Phase 9).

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
| I | Pass | the confirmation dialog has its focus on the primary and cancels on Esc; the shell never approves; sample data has no approve path (every write answers 409) |
| II | N/A | no AI output |
| III | Pass | AC ids and wording are the epic's; the four ACs added on 2026-12-16 (3.6, 3.7, 3.8, 7.1) are the epic's own after the re-pull |
| IV | Pass | no write path in the shell; Undo and confirmation belong to the actions that use them |
| V | Pass | the hash carries places only; service text is rendered as text; About shows no secret; the pack is made-up data scanned by `check:secrets`, the cookie stays HttpOnly and its name carries only the port |
| VI | Pass | neutral vocabulary; both platforms' fixtures in every screen proof; the sample PRs come from both mocks |
| VII | Pass | one route table, one shortcut table, three layout modes |
| VIII | Pass | every state is a state with a way out; Undo before confirmation for reversible actions; story 8's empty states are one table in few words |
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
web/src/ui/NoData.tsx           (story 8) the shared "why is this empty" component, its wording table, useDataState, stories
web/src/shell/                  (story 8) SampleBanner, SessionLost, the sample-data choice and the second client
server/src/sections/sync/       (story 8) GET /api/v1/data-state
server/src/sections/sample/     (story 8, new section, tier 7) pack/, the in-memory world, /sample/api/v1/* (GET only)
packages/shared/                (story 8) DataState, tokenCookieName(port), client 401 handling, the `prefix` client option
scripts/build-sample-pack.ts    (story 8) dev tooling that uses the mocks; `check:sample`
e2e/sync/, e2e/sample/, e2e/service/   (story 8) empty states, first run, sample data, session lost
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

### D13. The state of the data is a server read; a screen never infers it from an empty list

The source of every "why is this empty?" is `GET /api/v1/data-state`, owned by `sync` (it already owns sources, their sync state and the stored PR snapshots; credentials are in its `dependsOn`). One small response, no table:

```text
phase     no-source | first-sync | problem | ready
sources   [{ sourceId, displayName, state (the SyncState), reason?, resumeAt?, progress?: { done, of }, credential: ok | missing | refused | expired | unknown }]
openPrs   number | null        open PRs held in the snapshots; null when unknown, never 0
```

`phase` is computed once, on the server, in this order: no sources is `no-source`; every source `never` or `syncing` with nothing cached is `first-sync`; a source `failed`, `partial` or with a credential that is not `ok` is `problem` (the worst source is named first); else `ready`. Each view then adds the two facts only it knows, in its own response (a new field, additive): the number of rows hidden by its filters and the total before them (`filteredOut`, `total`; the Full queue and History have them, Focus has `openInSources` from the queue it reads, Team health has `historyDays` and `neededDays`). The shared component (D14) takes the data state and the view's facts and picks the state:

| Data state and view facts | State | Next step |
|---|---|---|
| `no-source` | No source yet | Open Settings, Sources; Try with sample data |
| `first-sync` | Reading your pull requests from Contoso, 3 of 12 repositories | none, live |
| `problem` for the source behind the view | Couldn't read Contoso: the token was refused | open the credential, Test, or "try again at 14:05" |
| `ready`, `filteredOut > 0` | No PRs match Source: GitHub | Clear filters |
| `ready`, `total = 0` or nothing waiting | Nothing waiting on you. 4 open PRs in your sources. | Show all open |
| the place is registered as planned | Focus arrives soon | Open Full queue |
| Team health, `historyDays < neededDays` | Needs 2 weeks of history; you have 1 day | none |
| the read itself failed | an error with the cause | Try again |

It updates live: `sync` already sends `invalidate` for the sync status on the live channel (ADR-0008); the data state shares that key, so the first-sync progress moves without polling. This fixes #677 at its cause: Focus and Team health were placeholders with the "no source" sentence written in, and nothing read the sources. Rejected: the client combining `/sources`, `/credentials` and `/sync/status` itself (three reads, three loading states, and every screen reimplementing the precedence); the state inferred from `items.length === 0` (what #677 shows is wrong).

### D14. One component, `NoData`, in the `ui` section, one wording table

`web/src/ui/NoData.tsx` takes `{ dataState, facts, view, onAction }` and renders `EmptyState` or `ErrorState` (loading is the screen's own `LoadingRows`, until the state is known). The wording lives in one table beside it (a title, one line, one action label per state; short, constitution VIII), and counts use `count()` from `packages/shared/src/names.ts` so "1 PR" and "2 PRs" read right. A hook `useDataState(api, live)` reads the route and refreshes on the sync-status invalidation. Every screen that can be empty calls it: Focus, Full queue, History, Team health, the Identity panel in Settings, the PR panel. `Screens.tsx`' hand-written placeholders go. A unit test walks `web/src` for the old sentences ("No source is connected yet" outside `NoData`) so a screen cannot grow its own. One story per state in `web/src/ui/NoData.stories.tsx`.

Where a screen is not built, the place is registered with `status: 'planned'` in the route table, and the shell draws `NoData` in its `planned` state; F03's PR that mounts Focus deletes the line. This is the "Focus isn't built yet, so it should say that" of #677.

### D15. Sample data is a served in-memory world, seeded from a committed pack made from the mocks

The requirement: the made-up PRs of the mock scenarios, every screen labelled, nothing stored as real, never mixed, one click to leave, and **the mocks are not in the production path** (they are dev dependencies: `@prdash/mock-github`, `@prdash/mock-ado` in `server`'s devDependencies, run by `dev-mock.ts` only).

How:

1. **The pack.** `scripts/build-sample-pack.ts` (development tooling; it may import the mocks) starts the mock platforms on the `default` scenario, runs the app's real sync into a throw-away database, picks about a dozen open PRs (each Focus reason, a Critical one, both platforms, a draft, one waiting on a rebase) and a few closed ones, and writes the rows the read services need to `server/src/sections/sample/pack/sample-pack.json` with every timestamp as an offset before a reference instant. **The pack is a per-table dump over an allow-list** (T035 finding): the tables of PR data (`source`, `scope_node`, `pull_request` and its child tables, `pr_involvement`, `source_identity`, `closed_pr`, `pr_interaction`, the directory tables); credentials, jobs, settings, Activity and the event log are never in it, and `meta` carries only the schema version and a made-up principal. Every table in the schema is either on the allow-list or on a named exclusion list, and a test fails when a migration adds a table that is on neither, so a new table needs a decision. The builder rewrites each source's `base_url` to a made-up host (`https://github.sample.invalid`, `https://dev.azure.sample.invalid/contoso`), because links come from it and the mock's is a loopback address; it also rewrites the times held inside JSON (`closed_pr.snapshot`). It is committed. `npm run check:sample` rebuilds it in memory and fails if the committed file differs (the same idea as `check:contracts`), so a schema change cannot leave the pack stale; `check:secrets` scans it; `check:budgets` caps its size.
2. **The world.** A new server section `sample` (tier 7; owner decision D21) builds, on the first sample request, a second database, **in memory** (`:memory:`, never a file), runs the storage migrations on it and loads the pack with the times moved to now **by a whole number of weeks** (the same weekday and time of day; wait times count working hours, and T035 measured 75 h instead of 84 h after a two-day move), so ages are right today. It constructs the same read services as the real app (queue, Focus, History, Team health, PR detail) over that handle and the memory adapters the sections already have for tests (`createMemoryFocusStateStore` is one). The services and their filters, sorting, search and counts are therefore the real ones, not a second copy that can drift. It drops the world after ten minutes without a sample request. **T035, the spike, proved it** (branch `f18-sample-spike`, now deleted): `serviceCompose(wiring)({ db, … })` already builds every read service from a database handle and `openMemoryStorage()` exists, so no section needs a port; the queue, Focus and History answered from the memory copy matching the real service PR for PR, the real database file was byte-identical afterwards and the mock's request count did not move.
3. **The routes.** `sample` registers the read routes of the shared route table under `/sample` (so a sample read is `/sample/api/v1/queue`, and the web client's existing `baseUrl` option is the whole client change; the same definitions, so the same schemas validate the answers). **Only `GET` handlers are mounted** (T035 found that the sections' handler lists mix reads and writes: `POST /queue/settings`, the Focus snooze and hide routes, so the section filters on `route.method === 'GET'`): `queue`, `queueSettings`, `history`, `historyEntry`, `focus`, `focusCount`, `focusWhy`, and Team health's once the metrics section has a route; everything else under the prefix, any method, answers `409 sample-data` ("This is sample data; nothing was changed"). The prefix is behind the same launch guard as every other route. There is no sample data state: the shell hands `NoData` the phase `sample` itself, so an empty filtered view in sample data says what the filter did, never "no source".
4. **Never mixed.** The only thing `sample` reads from the real database is the count of sources, on every request, through one function; at one or more it answers `409 sample-ended` and the client leaves sample data. No sample handler is given the real database handle, so no write can reach it; a test hands the handler a real file and asserts it is byte-identical after a full walk, and that the mock platforms' request logs are empty. The web client (D18, owner decision) holds the choice in session storage and builds a second `ApiClient` with `baseUrl: '/sample'`; the shell passes that client **only to data screens** (Focus, Full queue, History, Team health, the PR panel) and the real client always to Settings, Sources, Credentials, About and the data-state read, so a real source can never be shown beside sample rows and a sample row can never reach a settings panel (the `ScreenProps` type has `dataApi` and `api`, and Settings' panels receive only `api`).
5. **The label.** A `SampleBanner` in the shell's `notice` slot (replacing `SyncBanner` while sample data is on): "Sample data: made-up pull requests. Nothing here is real or saved." with "Leave sample data" and "Connect a source"; the page title is prefixed "Sample data"; the top bar shows the same tag; links to a platform render but are disabled with a tooltip. Contrast and 44 px targets are held by the route-table run, which now runs once more with sample data on.
6. **Production.** The release bundle contains the pack (a JSON file, a few tens of KB) and the `sample` section; it does not contain the mocks. Two checks: a dependency-cruiser rule that nothing under `server/src` imports `mocks/*` or `@prdash/mock-*` except `src/bin/dev*.ts`, and `web/test/build-output.test.ts`'s sibling for the server bundle asserting no `mock-github`, `mock-ado` or scenario strings in it.

*Rejected*: running the mock servers inside the app (the mocks and their ports in the production path, git repositories on disk, real-looking network activity the no-telemetry allowlist would have to excuse); writing sample rows into the real database behind a `sample` flag (stored, mixable, and leaving would be a delete); precomputed JSON per route and query (filters, search, sorting and counts would be a copy that drifts, and the first new query parameter breaks it); fixtures in the web bundle (bloats the bundle, ships to people who never use it, and a second implementation of the read model).

### D16. A lost session is one app-level fact, not an error per panel

`@prdash/shared`'s client reads the status before the body: a **401** throws `ApiError(401, 'unauthorized')` whatever the body (the service's refusal is plain text, which is what "the reply is not JSON" was), and calls an `onUnauthorized` hook once. The shell owns it: a `SessionLost` banner at the top of the frame ("This page is no longer signed in to PR Review Dash. Open it again with `prdash open`."), no Try again, the screens keep what they have drawn (their next error is not shown, so there is no stack of messages). The live channel stops when the hook fires; and because a browser does not expose the status of a failed WebSocket upgrade, an upgrade that fails twice in a row asks `GET /version` and stops if that is a 401 (otherwise it keeps its capped retry). A network failure is not a 401 and stays a per-panel error with Try again. **The cookie name is `prdash_token_<port>`** (`tokenCookieName(port)` in `@prdash/shared`; the guard receives the listening port; the browser never reads it, it is HttpOnly), because browsers scope cookies by host, not port, so two copies on `127.0.0.1` overwrote each other's `prdash_token`. `prdash open` and every test that sets the cookie use the function. Proof: an e2e that restarts the service under an open page, and one that runs two copies on two ports in one browser context.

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
Phase 9   Empty states    T035-T048         US8 (#679): spike, data state, NoData, screens, first run, lost session, cookie, sample pack, sample world, sample mode, proofs, docs, converge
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
| 8.1, 8.2, 8.3, 8.4, 8.5 | unit (the state table over the data state and facts) and e2e (each state forced through the mocks: no source, first sync with progress, failed, refused credential, rate-limited, synced and empty, filtered, planned, not enough history), three viewports, axe in both themes | `web/src/ui/NoData.test.tsx`; `e2e/sync/empty-states.spec.ts` |
| 8.6 | unit (the server's `phase` for every combination of sources) and e2e (a list that is empty while a source syncs, fails or is absent never reads as "nothing waiting"; a failed read is an error, not "no source") | `server/src/sections/sync/test/data-state.test.ts`; `e2e/sync/empty-states.spec.ts` |
| 8.7 | unit (no screen draws its own "no source" sentence) and a story per state | `web/src/ui/NoData.test.tsx`, `NoData.stories.tsx` |
| 8.8 | e2e (clean folder, add a source through the mocks, watch the sync, see the PRs, no wrong state at any step) | `e2e/sync/first-run.spec.ts` |
| 8.9, 8.10, 8.13 | e2e (offer only with no source; label and title on every data screen at three viewports in both themes with axe; leave in one click) | `e2e/sample/sample.spec.ts` |
| 8.11, 8.12 | integration (the data folder byte-identical after a walk of every screen and every write; mock request logs empty; a source added ends sample data; real data never in sample answers) and e2e | `server/src/sections/sample/test/never-real.test.ts`; `e2e/sample/sample.spec.ts` |
| 8.14 | unit (the client turns any 401 into `unauthorized` and fires the hook once) and e2e (restart the service under an open page: one message, no Try again, the live channel stops) | `packages/shared/src/client.test.ts`; `e2e/service/session-lost.spec.ts` |
| 8.15 | unit (`tokenCookieName`) and e2e (two copies on two ports in one browser context stay signed in) | `server/src/sections/service/test/launch-guard.test.ts`; `e2e/service/session-lost.spec.ts` |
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
| The sample world needs more than a seed | Settled by T035: every read service takes a database handle through `serviceCompose`; the remaining risk is a new table or a new write route, held by the allow-list test and the GET-only mount |
| The sample pack drifts from the schema | `check:sample` rebuilds it from the mocks and fails on a difference; the migrations run on it in a test |
| Sample rows leak into real data, or real data into sample | the two clients and the 409 `sample-ended` rule (D15 point 4); the never-real integration test |
| The empty-state copy grows wordy again | one wording table, reviewed once; constitution VIII (title, one line, one step) |
| Consistent names (#129) is wording | settled in the issue against the walkthrough's labels (decision 10); no separate list exists |

## Complexity Tracking

| Item | Why | Simpler alternative rejected because |
|---|---|---|
| A new section `sample` and an ADR (D15) | the sample world must build four tiers' read services over a second, in-memory database; a section is the unit the dependency rule, the suites and the namespace attach to | putting it in `service` makes the composition root own a feature; putting it in the web needs a second copy of the read model |
| Two API clients in the shell (D15) | makes "never mixed" a type, not a discipline | one client with a flag lets any panel read the wrong world |
| Hash plus in-memory scroll (D2) | reload and Back agree on the place; scroll is cheap and session-only | storing scroll in the address makes links noisy |
| One `ConfirmDialog` (D5) | one focus and Esc behaviour for every confirmation | per-feature dialogs drift |
| A shell-level run over every place (D11) | catches a screen that forgets axe or a width | trusting each PR to remember |
