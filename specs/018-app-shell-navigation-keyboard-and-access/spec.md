# Feature Specification: F18 App shell: navigation, keyboard and accessibility

**Feature Branch**: `f18-app-shell` (the planning PR is `f18-plan`)

**Created**: 2026-12-16

**Status**: Specified (planned; much of the shell is built and merged). The PO answered the ten open questions on PR #248 (2026-12-16); they are recorded under Decisions. **User story 8 (empty and no-data states, sample data, a lost session) was added on 2026-12-17 from issue #679 and is planned only: its acceptance criteria are proposed here, and the epic gets them before any task is synced (principle III).**

**Input**: Epic #123, pulled with `/speckit-github-pull 123`

## Source *(mandatory)*

- **Epic**: [#123](https://github.com/wdonaldson/side-car/issues/123), pulled 2026-12-16 (snapshot in `github/`)
- **Milestone(s)**: M1 (navigation, keyboard, states), M2 (accessibility, widths)
- **Walkthrough**: [`#tab=settings&scope=global&stab=agent`](../../docs/learn/review-queue.html#tab=settings&scope=global&stab=agent), [`#tab=health`](../../docs/learn/review-queue.html#tab=health), [`#review=2`](../../docs/learn/review-queue.html#review=2), [`#review=2&viewall=1&modal=approve`](../../docs/learn/review-queue.html#review=2&viewall=1&modal=approve)
- **UX review behind the epic**: [docs/reviews/2026-12-ux-walkthrough.md](../../docs/reviews/2026-12-ux-walkthrough.md) (38 findings, 10 High)
- **User story 8**: [#679](https://github.com/wdonaldson/side-car/issues/679) (sub-issue of the epic, label `type:feature`), with the bugs [#677](https://github.com/wdonaldson/side-car/issues/677) (Focus and Team health say no source is connected when one is) and [#678](https://github.com/wdonaldson/side-car/issues/678) (a lost session reads "the reply is not JSON") folded in, and the owner's decision D16 (2026-12-17, on #679): with no source connected the empty state offers "Try with sample data".
- **Plan, data model, tasks**: [plan.md](plan.md), [data-model.md](data-model.md), [tasks.md](tasks.md). The epic's Execution block and the board status are not written yet: the epic now carries the new acceptance criteria (re-pulled 2026-12-16), and sync runs after this PR merges.
- **Built already**: the shell was built before this spec existed: the layout primitives (F00 T059, merged), and the app shell, About and hash routes (merged in #207). [tasks.md](tasks.md) says, task by task, what is done, what is partial and what is not started.

## Constitution check *(mandatory)*

- **I. An approval means a person read the change**: the shell hosts the confirmation dialog an approval uses (focus on the primary, Cancel cancels). It never approves anything itself.
- **II. AI is advisory**: N/A. The shell shows no AI result; the states and the About text never describe a PR as "clean".
- **III. GitHub holds the scope; the loop closes there**: the ACs below are the epic's, with its IDs and wording. Where the epic is silent or two parts disagree, the spec lists it under the open questions and the owner fixes the epic first. No sub-issue is created or changed by this plan.
- **IV. Nothing posts without a click**: About says so (AC-F18-6.1). The shell has no write path of its own. Sample data has none either: every write answers that it is sample data (AC-F18-8.11).
- **II (story 8)**: sample PRs show the AI state the real screens show ("not run", or a scripted finding labelled as sample), never "clean".
- **V. Safe by construction** (story 8: the sample pack holds made-up data only and is scanned by `check:secrets`; the session cookie stays HttpOnly, only its name changes with the port; the lost-session message names the command, never a token): the hash carries places, never secrets or PR text (the one-time launch code `prdash open` uses is exchanged and dropped from the address by the service); text from the service is rendered as text; About shows no secret.
- **VI. Both platforms or it isn't done** (story 8: the sample PRs come from both mocks): not platform-specific; the shell shows both platforms' sources, names neutral concepts, and every screen proof uses both platforms' fixtures.
- **VII. Built to grow**: screens are registered places in one route table; the keyboard model and shortcuts list are tables a screen adds rows to; layout is three modes every screen shares.
- **VIII. Calm by default**: every list has loading, empty, error, offline, rate-limited, partial and expired-credential states with what to do; nothing blocks on the network; Undo instead of confirmation for reversible actions. User story 8 makes the empty states one model read from the server, in few words (dense, not wordy): a title, one line, one next step.
- **IX. Evidence over assertion**: every AC has a tagged proof ([plan.md](plan.md#proof-for-every-ac)); screenshots come from the running app on fixture data; the browser matrix is a CI job (#205).
- **X. Proven by section** and **XI. Transparent by default**: the `shell` section has a logger namespace, a unit suite and a proof suite; user-visible actions taken in the shell go to the Activity log.
- **XII. Every screen, every device**: this feature *is* principle XII's implementation: fluid layout from 360 px to a wide monitor, 44 px touch targets on touch layouts, no fixed widths (`check:styles`), phone, tablet and desktop proofs.

## Visuals *(mandatory for anything a user sees)*

| View | What it shows |
|---|---|
| ![Settings with Back](../../docs/visuals/F18-app-shell/settings-back.png) | Settings opened from a link shows where Back goes; Esc does the same. Deep link `#tab=settings&scope=global&stab=agent`. |
| ![Team health with Back](../../docs/visuals/F18-app-shell/health-back.png) | Team health has a header with Back. Deep link `#tab=health`. |
| ![Unviewed files group](../../docs/visuals/F18-app-shell/review-unviewed-group.png) | Since your review: the file strip includes every file still to view (unchanged ones as a collapsed group), so it agrees with the approve count. Deep link `#review=2`. (The review screen is F06; the shell shows it.) |
| ![Approve confirmation](../../docs/visuals/F18-app-shell/modal-approve-focus.png) | Confirmation dialog: action-named button, focus on the primary, Esc or Cancel cancels. Deep link `#review=2&viewall=1&modal=approve`. |

The folder also holds phone, tablet and About shots. The PO decided (question 9) that the epic lists them too; the epic's table still shows four at the 2026-12-16 pull, so they are listed here. They are:

| View | What it shows |
|---|---|
| ![Focus on a phone](../../docs/visuals/F18-app-shell/phone-focus.png) | Focus tiles as a scrollable chip row at 390 px (`phone-focus.png`). |
| ![Queue on a phone](../../docs/visuals/F18-app-shell/phone-queue.png) | The Full queue as cards on a phone (`phone-queue.png`). |
| ![PR on a phone](../../docs/visuals/F18-app-shell/phone-phone-detail.png) | A PR as its own pane, with Back in the header (`phone-phone-detail.png`). |
| ![Files on a phone](../../docs/visuals/F18-app-shell/phone-phone-files.png) | The file drawer on a phone (`phone-phone-files.png`). |
| ![Review on a phone](../../docs/visuals/F18-app-shell/phone-review.png) | A review on a phone (`phone-review.png`; the screen is F06). |
| ![Settings on a phone](../../docs/visuals/F18-app-shell/phone-settings.png) | Settings with the scope as a picker (`phone-settings.png`). |
| ![Review drawer on a tablet](../../docs/visuals/F18-app-shell/tablet-review-drawer.png) | The action column as a slide-over drawer at 768 px (`tablet-review-drawer.png`). |
| ![About](../../docs/visuals/F18-app-shell/about.png) | About on a desktop, with its phone and tablet shots (`about.png`, `about-phone.png`, `about-tablet.png`). |

The empty, sample-data and lost-session states of user story 8 are not built, so they have no shots yet. They are added to `docs/visuals/F18-app-shell/` by the build (tasks.md T047), one per state, and listed here then.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Get back to exactly where I was (Priority: P1)

Wherever a link takes the user (Settings, Team health, a review, a credential), they can get back to the same view, selection, PR, file, scroll and unsent text.

**Why this priority**: the UX review found Settings and Team health were dead ends and that leaving a review lost the review and any typed comment.

**Independent Test**: open a screen, scroll and select, follow a link to Settings, press Back or Esc, and compare.

**Acceptance Scenarios** (IDs from the epic; never renumber):

- **AC-F18-1.1** **Given** any link that opens Settings, Team health or a review, **when** the user presses "← Back" or Esc there, **then** they return to the same tab, view, selection, Focus filter and scroll.
- **AC-F18-1.2** **Given** a review with a typed comment, **when** the user opens Repo settings and comes back, **then** the review, file, diff mode and the typed text are restored.
- **AC-F18-1.3** **Given** review mode, **when** the user clicks the active top tab, **then** the review closes to that tab.
- **AC-F18-1.4** **Given** a multi-selection in the Full queue, **when** the user opens a review and comes back, **then** the selection is restored.

Decisions that read these ACs (PO, 2026-12-16; see Decisions): AC-F18-1.2, 1.3, 1.4, 2.4 and 5.1 need screens other features build (F06, F07, F08), so they stay F18's, are **blocked** until then, and the owning feature's PR supplies the screen and the proof. For AC-F18-1.1, tab, view, selection and filters live in the address (so reload and Back agree), and scroll is kept in memory per history entry (a reload loses scroll).

---

### User Story 2 - Keyboard that does what the focused thing says (Priority: P1)

Enter and Esc do what the focused element and the current place say, never a hidden global action, and every control is reachable by Tab.

**Why this priority**: Enter on a focused Cancel once confirmed an approval; a keyboard that guesses is a keyboard that approves the wrong thing.

**Independent Test**: focus each kind of control and press Enter and Esc; Tab through each screen.

**Acceptance Scenarios**:

- **AC-F18-2.1** **Given** focus on a button or link, **when** Enter is pressed, **then** that element activates and no global shortcut fires.
- **AC-F18-2.2** **Given** a confirmation dialog, **when** it opens, **then** focus is on the primary, Tab stays inside, Esc or Cancel+Enter cancels, and focus returns to the opener.
- **AC-F18-2.3** **Given** any screen, **when** navigated with Tab only, **then** every action available by mouse is reachable and shows a focus ring.
- **AC-F18-2.4** **Given** a composer with text, **when** Esc is pressed, **then** the user is asked before the text is discarded.

---

### User Story 3 - Accessible, responsive and honest (Priority: P1)

The app meets WCAG 2.2 AA in both themes and at supported widths, and the user always knows whether data is loading, stale, failed or rate-limited.

**Why this priority**: contrast of secondary text was below AA, large parts could not be reached by Tab, and below 1280 px the layout broke.

**Independent Test**: run axe and the contrast check on every screen in both themes; render at six widths; force each system state.

**Acceptance Scenarios**:

- **AC-F18-3.1** **Given** both themes, **when** the automated accessibility check (axe) and the contrast check run on every screen, **then** there are no AA violations.
- **AC-F18-3.2** **Given** widths 1920, 1440, 1024, 768, 390 and 360 px, **when** each main screen renders, **then** nothing overlaps, the page never scrolls sideways, and every action is reachable.
- **AC-F18-3.3** **Given** a sync in progress, a failed sync, a rate limit or an expired credential, **when** the user looks at any list, **then** its state is shown with what to do.
- **AC-F18-3.4** **Given** an empty view, **when** shown, **then** it names the view or filter that caused it and offers a way out.
- **AC-F18-3.5** **Given** the Full queue or a review at 1280 px or wider, **when** the user drags a column divider (or focuses it and presses ← or →), **then** that column resizes, the middle column reflows and hides lower-priority table columns as it narrows (never below 360 px), the widths are kept per layout across reloads, and double-click or Home resets them. From 768 to 1279 px only the left divider shows; phones have none.

Decisions that read AC-F18-3.5 (PO): it applies to the Full queue's rows (F02). When the middle column narrows, the lowest-priority cells hide first: labels, then size, then age. Title, status and AI state never hide. On a phone the rows become cards.

**Added to the epic on 2026-12-16** (PO decision, question 5; re-pulled into `github/`, so they are the epic's own ids and wording):

- **AC-F18-3.6** **Given** a reversible action (snooze, hide, reassign, close from the list, a local settings action), **when** it is done, **then** a toast offers Undo for 6 seconds (paused while it has focus or the pointer, announced politely, dismissed by Esc, one at a time), and Undo restores the previous state.
- **AC-F18-3.7** **Given** the user's system asks for reduced motion (`prefers-reduced-motion`), **when** any screen, drawer, sheet or toast opens or closes, **then** it does so without animation.
- **AC-F18-3.8** **Given** the app is offline or only partially synced, **when** the user looks at any list or panel, **then** the state is shown with what is missing and what to do, and what is already cached stays readable.

---

### User Story 4 - Links and browser history (Priority: P2)

The user can bookmark or share a link to any screen, and browser Back and Forward work.

**Why this priority**: the URL never changed, so browser Back left the app and nothing could be bookmarked.

**Independent Test**: reload and open a copied link at several places; press Back and Forward through a sequence.

**Acceptance Scenarios**:

- **AC-F18-4.1** **Given** any place in the app, **when** the user reloads or opens a copied link, **then** the same place opens.
- **AC-F18-4.2** **Given** a sequence of navigations, **when** the user presses browser Back and Forward, **then** the app moves through them without leaving.

---

### User Story 5 - Phones and tablets (Priority: P1)

The layout is fluid from a 360 px phone to a wide monitor, and the user can triage, read, comment and approve on a phone, with the same read-before-approve rule.

**Why this priority**: the owner decided that review happens on a phone too (2026-12-16).

**Independent Test**: at 390 px, open Focus and a PR, and do each of those things by touch.

**Acceptance Scenarios**:

- **AC-F18-5.1** **Given** a 390 px phone, **when** the user opens Focus and a PR, **then** they can triage and read its details, using touch targets of at least 44 px. (Owner, 2026-12-17: full review on a phone is out of scope until there is a secure way to connect one.)
- **AC-F18-5.2** **Given** a phone, **when** the user goes from list to PR to review, **then** the header's Back and the browser's Back return them step by step.
- **AC-F18-5.3** **Given** any width from 360 to 1920 px, **when** the window is resized, **then** the layout reflows without a reload and keeps the current place.

---

### User Story 6 - What the app is (Priority: P1)

The user or a lead introducing the app can read in the app what it is: a helper over GitHub and Azure DevOps, which stay the systems of record. (Owner's decision, 2026-12-16.)

**Why this priority**: people who meet the app need to know it does not replace their platforms, and that nothing is posted without their click.

**Independent Test**: open About from the menu and from Settings at three widths.

**Acceptance Scenarios**:

- **AC-F18-6.1** **Given** any screen, **when** the user opens About (from the menu, and from Settings), **then** it says the app is a helper tool: the repositories and their platforms (GitHub, Azure DevOps) are the systems of record; the app does not replace them but provides a harness to manage the load of many systems, projects and repos; actions are posted to the platform under the user's own account only on a click; the platform's policies decide; local data is a working copy. The wording matches the README section "What this tool is, and what it is not".
- **AC-F18-6.2** **Given** About, **when** shown, **then** it also lists the version, the data folder, the connected sources and engines (no secrets), the licence and links to the README and onboarding guide, and works at phone, tablet and desktop.

---

### User Story 7 - Supported browsers (Priority: P1)

The shell works the same in the browsers people use; Safari's own habits do not leave a control unreachable.

**Why this priority**: the owner asked for Chromium, Firefox and WebKit runs in CI (#205), and a first WebKit run found real gaps (the plan's convergence section).

**Independent Test**: run the shell's specs in Chromium; on the three engines at the cross-browser pass (#442).

**Added to the epic on 2026-12-16** (PO decision, question 7; re-pulled into `github/`):

- **AC-F18-7.1** **Given** the app, **when** the shell's proof suites run in Chromium, **then** all pass, and in Firefox and WebKit at the cross-browser pass (#442); and Safari's Tab gap (Tab skipping buttons unless the user changes a Safari setting) is fixed in the app by a managed focus order, not left to the browser.

---

### User Story 8 - Know why a screen is empty, try the app without a source, and know when the session is lost (Priority: P1)

Every screen that shows data says why it has none and what to do next, from the real state of the app: no source yet, a first sync running, a source that failed, nothing waiting, filters that hide everything, not built yet, not enough data. With no source connected the user can try the app on made-up sample pull requests, clearly labelled, and leave in one click. A session the browser has lost is said once, for the whole app, in words that fix it. (Owner request on #679, 2026-12-17; decision D16.)

**Why this priority**: trying the installed app showed that each screen has its own idea of "empty", some are wrong (#677: Focus and Team health said no source was connected while one was and the Full queue listed its pull requests), and a lost session read like a server fault (#678). A first-time user cannot tell "still syncing" from "broken" from "nothing to do", and cannot see what the app does before trusting it with a credential.

**Independent Test**: start with a clean data folder and walk Focus, Full queue, History and Team health; add a source and watch each screen change; force each state through the mocks; stop and restart the app under an open page.

**Acceptance Scenarios** (**proposed**: ids and wording are written here from #679, #677, #678 and D16; they are not in epic #123 until the owner adds them, and nothing is synced to sub-issues before that; once in the epic they are never renumbered):

*Why is it empty (#679)*

- **AC-F18-8.1** **Given** no source is connected, **when** the user opens Focus, the Full queue, History or Team health, **then** the screen says no source is connected, and its next steps are "Open Settings, Sources" and "Try with sample data" (AC-F18-8.9), and nothing else; it does not show a spinner, an error or a count.
- **AC-F18-8.2** **Given** at least one source is connected, whatever its state, **when** any screen has nothing to show, **then** it never says that no source is connected (#677); a source whose first sync is running says so, with the source's name and its progress ("3 of 12 repositories"), updates live, and offers nothing to click.
- **AC-F18-8.3** **Given** a source whose sync failed, whose credential was refused, expired or is missing, that is rate-limited or that is unreachable, **when** a screen has nothing to show because of it, **then** it names the source and the cause in a short phrase and offers the next step that fixes it (open the credential, Test, or wait until the time given), never the text of a PR and never a secret.
- **AC-F18-8.4** **Given** every source has synced and the view has nothing, **when** the cause is the view itself, **then** it says what is true ("Nothing waiting on you. 4 open PRs in your sources.") and offers "Show all open"; **when** the cause is the filters, **then** it names them ("No PRs match Source: GitHub") and offers "Clear filters". It never offers a way out that would show the same nothing.
- **AC-F18-8.5** **Given** a screen that is not built yet (Focus until F03 mounts it), **when** the user opens it, **then** it says so and offers the screen that has the data ("Focus arrives soon. Your PRs are in Full queue."); **given** Team health with less history than it needs, **then** it says how much it needs and how much there is ("2 weeks of history; you have 1 day") and offers nothing to click. An unknown amount reads "unknown", never 0.
- **AC-F18-8.6** **Given** any of the states above, **when** a screen decides which one to show, **then** the state comes from the service (sources, credentials, sync status) and the view's own server-side counts, never from the list being empty or the request being pending: a list that is empty while a source is syncing, failed or absent reads as that state, and a list that failed to load reads as an error with Try again.
- **AC-F18-8.7** **Given** the app's screens (Focus, Full queue, History, Team health, Settings' panels, the PR panel), **when** any of them has no data, **then** it is drawn by one shared component with one wording table, so the same state reads and looks the same everywhere; every state has a Storybook story, and a unit test fails if a screen draws its own "no source" text.
- **AC-F18-8.8** **Given** a clean data folder and the mocks, **when** the user opens the app, adds a source and waits, **then** the first-run path is proved end to end: no source, the source added, the first sync's progress, the PRs in the Full queue and Focus (never a wrong state in between).

*Try with sample data (D16)*

- **AC-F18-8.9** **Given** no source is connected, **when** an empty state is shown, **then** it offers "Try with sample data"; **given** one or more sources, **then** it never does, and a link or stored choice for sample data is ignored.
- **AC-F18-8.10** **Given** sample data is on, **when** the user opens Focus, the Full queue, History, Team health or a PR, **then** they show a fixed set of made-up PRs (the mock scenarios' PRs, from both platforms), and every screen carries the same visible label that this is sample data, in the page title too; links to a platform are shown but disabled.
- **AC-F18-8.11** **Given** sample data is on, **when** the user uses any screen, **then** nothing is synced, stored or sent as real: no row or file is written to the user's data folder, no credential is read, no platform or other host is called, and every write (snooze, hide, comment, approve) answers that it is sample data and changes nothing.
- **AC-F18-8.12** **Given** sample data is on, **when** a source is connected (here or in another tab), **then** sample data ends: the next read shows only real data, with no sample row among them; and **given** real data, **then** a sample PR never appears in it. Settings, Sources and credentials are always the real ones.
- **AC-F18-8.13** **Given** sample data is on, **when** the user clicks "Leave sample data", **then** one click returns to the empty state they came from with the label gone, and "Connect a source" is one click away from the label on every screen.

*A lost session (#678)*

- **AC-F18-8.14** **Given** the browser's session is not the app's current one (the app was restarted, or another copy replaced the cookie), **when** any call answers 401, **then** the app shows one message at the top, not one error per panel: "This page is no longer signed in to PR Review Dash. Open it again with `prdash open`.", with no Try again; the screens keep what they have drawn, and the live channel stops retrying.
- **AC-F18-8.15** **Given** two copies of the app on one machine (different ports, for example a demo and the real one, or two data folders), **when** each is opened in the same browser, **then** neither signs the other out: the session cookie's name is unique to the port (`prdash_token_4777`).

---

### Edge Cases

- The place you return to no longer exists (a PR merged meanwhile): return to its list with a note.
- A deep link to a PR you can't see: say so and open Focus.
- An address the app does not know opens Focus.
- A screen opened from a link with nowhere before it: Back goes to Focus.
- A modified click on a navigation link (new tab, new window) is left to the browser.
- A service that does not answer: the screen keeps its statement, says what failed and offers to try again; it is never blank.
- A copied link carries only the place (the hash): a one-time launch code is exchanged by the service and dropped from the address.
- (Story 8) A source is added while sample data is on: the sample label disappears at the next read and the user sees the real, first-sync state; nothing sample is kept.
- (Story 8) The service cannot say what state the app is in (the read fails): the screen shows an error with Try again, never "no source is connected".
- (Story 8) Sources exist but all are removed: the state is "no source" again and the offer returns.
- (Story 8) A source is connected but the user has excluded every repository from it: the screen says everything is excluded and offers Sources, not "nothing waiting".
- (Story 8) The service is stopped, not signed out: the connection error stays a per-panel error with Try again (a network failure is not a 401); only a 401 is the lost-session message.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Every navigation into Settings, Team health or a review MUST record the current place (tab, mode, view, selection, checked set, Focus filter, PR, file, diff mode, scroll, drafts: the first group in the address, scroll in memory per history entry, drafts held by the screen that owns the composer); each of those screens MUST show "← Back to <place>" in its header; Back MUST restore the place exactly.
- **FR-002**: Esc MUST close the innermost thing first: a menu, then a modal, then a composer (asking before discarding text), then go Back; it MUST NOT clear a multi-selection without saying so.
- **FR-003**: The hash MUST reflect the place, in the deep-link vocabulary of `docs/learn/README.md`; navigation MUST use history push, so browser Back, Forward, reload and bookmarks work.
- **FR-004**: Single-key shortcuts MUST act only when focus is not on an interactive element; Enter on a focused button or link MUST activate that element.
- **FR-005**: Modals MUST put initial focus on the primary action, trap focus, cancel on Esc and Cancel, return focus to the opener and carry `role="dialog"`.
- **FR-006**: `?` MUST list the keys for the current screen; `/` MUST focus search.
- **FR-007**: Every clickable MUST be a button or a link (or have the right role), reachable by Tab in reading order with a visible focus ring; toggles MUST be `role="switch"`; status MUST NOT rely on colour alone; text contrast MUST be at least 4.5:1, secondary text included; targets MUST be at least 44 px on every layout (the WCAG 2.2 minimum of 24 px is met by it; PO decision, question 6).
- **FR-008**: The layout MUST be fluid from 360 px to wide monitors (grid and flex, `clamp()` type and spacing, container queries for panels, no fixed column widths, no horizontal page scroll except inside long code lines). Wide: three columns. Medium: the action column is a slide-over drawer. Narrow: one column with push navigation (list, PR, review), Back in the header, a sticky bottom action bar and bottom sheets for menus.
- **FR-009**: On a phone: Focus tiles as a scrollable chip row; the queue's rows as cards; review with a file drawer, a unified diff and tap-to-comment with the Viewed control on every file; the Settings scope as a picker; tabs in a menu or a bottom bar.
- **FR-010**: Touch targets MUST be at least 44 px (on every layout, as built); safe-area insets MUST be respected; `prefers-reduced-motion` MUST be respected (AC-F18-3.7).
- **FR-011**: Every list and panel MUST have loading, empty (with what caused it and a way out), error, offline, rate-limited, partially synced and expired-credential states; "Synced 40s ago" MUST be live and clickable to sync now (offline and partial states: AC-F18-3.8).
- **FR-012**: Reversible actions (snooze, hide, reassign, close from list, local settings actions) MUST offer Undo in a toast for 6 seconds; irreversible ones MUST confirm first (AC-F18-3.6).
- **FR-013**: About MUST state what the app is and is not (AC-F18-6.1) and list version, data folder, sources, engines, licence and links (AC-F18-6.2).
- **FR-014**: When the Full queue's middle column narrows, its rows MUST hide the lowest-priority cells first (labels, then size, then age) and never hide title, status or AI state; on a phone the rows are cards (AC-F18-3.5; PO decision, question 3).
- **FR-015**: The shell MUST be supported and proven in Chromium, and in Firefox and WebKit at the cross-browser pass (#442), and Safari's native Tab gap MUST be closed by a managed focus order in the app (AC-F18-7.1).

- **FR-016**: Every screen that lists PRs or numbers MUST show one of the shared "no data" states (AC-F18-8.1 to 8.5) when it has none, drawn by one component with one wording table, chosen from the service's data state and the view's own counts, never from an empty list (AC-F18-8.6, 8.7). Copy is short: a title, one line, one next step (constitution VIII).
- **FR-017**: With no source connected the empty state MUST offer "Try with sample data" (AC-F18-8.9). Sample data MUST be served by the service from an in-memory world seeded from a fixed pack, with nothing written to the user's data folder, no credential read and no host called, read-only, labelled on every screen, never mixed with real data, and left in one click (AC-F18-8.10 to 8.13). The mocks MUST NOT be in the production path: the pack is generated from them at development time and committed (plan D15).
- **FR-018**: A 401 MUST show one app-level message and stop the live channel (AC-F18-8.14); the session cookie's name MUST be unique to the port (AC-F18-8.15).

### Key Entities

Client state only, no server table: see [data-model.md](data-model.md): the place (tab and parameters) and its address, the navigation history entries and their scroll, the column widths per layout, the theme choice, and drafts. User story 8 adds one read-only server view, the **data state** (what the app has: no source, first sync, a problem, ready), and one client flag, the sample-data choice; neither stores anything new.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-F18-1** Zero "no way back" screens in the e2e navigation suite.
- **SC-F18-2** Zero axe AA violations on every screen in both themes.
- **SC-F18-3** The shell's proof suites pass on Chromium, and on Firefox and WebKit at the cross-browser pass, #442 (the epic's, with AC-F18-7.1).

- **SC-F18-4** (proposed with story 8) After a source is added, no screen says "no source is connected" at any moment of the first-run path (AC-F18-8.8), and in sample data mode a check of the data folder and the mock request logs shows nothing written and nothing called (AC-F18-8.11).

## Platform notes *(when GitHub and Azure DevOps differ)*

Not platform-specific (the epic's). The shell names neutral concepts, and shows a platform's own word only where the platform is named (a source, an "open in GitHub" link).

## Backlog *(mandatory)*

Sub-issues of the epic today (snapshot [github/issues.json](github/issues.json)); the milestone is the issue's.

| Issue | Slice | Milestone | ACs | Built |
|---|---|---|---|---|
| #124 | Navigation stack: Back to where you were, Esc, URL history and bookmarks | M1 | AC-F18-1.1 to 1.4, 4.1, 4.2 | partial: routes, Back, Esc and scroll for Settings, Team health and About are merged (#207); review, composer and multi-selection parts wait for F06, F07, F08 |
| #125 | Keyboard model: Enter acts on the focused element, modal focus, Esc order, key help | M1 | AC-F18-2.1, 2.2, 2.4 | partial: 2.1 and the key list are merged (#207); the confirmation dialog and the composer are not built |
| #126 | Accessibility: semantic controls, Tab reach, focus ring, contrast and target size | M2 | AC-F18-2.3, 3.1 | partial: holds for the screens that exist, with axe in both themes; each new screen proves its own |
| #127 | Fluid, responsive layout from 360 px phones to wide monitors | M2 | AC-F18-3.2 | partial: the three layout modes, the primitives and the shell are merged; the checks at six widths run on the shell's screens |
| #128 | System states and real top-bar controls: loading, error, offline, rate limit, sync now, search, account | M1 | AC-F18-3.3, 3.4 | partial: loading, empty and error primitives and search are merged; offline, rate-limited, partial, expired and the Synced chip are not |
| #129 | Consistent names for the same action and the same place | M2 | AC-F18-2.3 | not started |
| #679 | Empty and no-data states, sample data, a lost session (story 8) | M1 | AC-F18-8.1 to 8.15 (proposed) | not started; planned in this PR |
| #677 | Bug: Focus and Team health say no source is connected when one is | M1 | AC-F18-8.2 | folded into #679 |
| #678 | Bug: a lost session shows "the reply is not JSON"; the cookie name is per port | M1 | AC-F18-8.14, 8.15 | folded into #679 |

Story 8 (#679, a sub-issue of the epic, already on the board as Ready) has no tasks yet; [tasks.md](tasks.md) Phase 9 proposes them, and `/speckit-github-sync` creates their sub-issues after the owner approves this plan. #677 and #678 are bugs under #123; #677 is fixed by AC-F18-8.2 and #678 by AC-F18-8.14 and 8.15, so the build PRs say `Closes #677` and `Closes #678`.

No sub-issue covers AC-F18-3.5 (resizable columns), AC-F18-5.1 to 5.3 (phones), AC-F18-6.1 and 6.2 (About), the Undo toast (AC-F18-3.6), reduced motion (3.7), the offline and partial states (3.8; #128 carries the states, the plan adds the id) or browser support (AC-F18-7.1). The plan proposes new sub-issues for them (see [tasks.md](tasks.md)); About gets its own sub-issue, which sync closes with the #207 evidence (PO, question 2). AC-F18-3.5 and 5.3 and About are built; the others are not. Prerequisites outside this feature: F00 (the primitives, the version and database information), F01 (the Synced chip's data), F02 (the queue the columns and cards belong to), F03 (Focus tiles), F06 (the review screen), F05 (actions and the bottom action bar), F07 (composers), F08 (multi-selection).

## Out of scope

- Native mobile apps.
- Sample data that can be edited, saved, exported or kept: it is read-only and gone when left (owner decision D16: nothing stored as real).
- A cloud or hosted sample: the sample is the local service's own in-memory world.
- Screen-reader optimisation beyond AA (later).
- The contents of the screens the shell hosts: Focus (F03), Full queue (F02), the review (F06), Settings (F11), Team health (F14).

## Assumptions

- The primitives (`AppFrame`, `SplitView`, `Sheet`, `CardList`, `Menu`, `Popover`, `Tooltip`, `Toggle`, `Button`, `Tag`, states) are F00 T059's and are done; this feature is how they are used and what the shell adds.
- A screen's place is its tab plus parameters in the address; per-entry state (scroll) is held in memory for the session, and drafts are held by the screen that owns the composer (data-model).
- The browsers supported are Chromium now, and Firefox and WebKit after the cross-browser pass (owner, 2026-12-17, amending the decision on #205); the shell's specs avoid assumptions that hold in one only.

## Decisions *(the PO's answers to the ten open questions, PR #248, 2026-12-16)*

Engineering and process decisions, taken by the PO. None waits for the owner.

1. **ACs that need other features' screens** (AC-F18-1.2, 1.3, 1.4, 2.4, 5.1): F18 keeps them, marked blocked; the owning feature's PR (F06, F07, F08) supplies the screen and the proof.
2. **About has no sub-issue**: create a sub-issue for About and let sync close it with the #207 evidence.
3. **Table columns (AC-F18-3.5)**: it applies to F02's rows. Lowest-priority cells go first: labels, then size, then age; title, status and AI state never hide. On a phone, rows become cards (FR-014).
4. **What Back stores (AC-F18-1.1)**: tab, view, selection and filters live in the address; scroll is kept in memory per history entry.
5. **Undo, reduced motion, offline and partial states**: they get ids (AC-F18-3.6, 3.7, 3.8, now in the epic).
6. **Touch target size**: 44 px on every layout, as built (FR-007, FR-010).
7. **Browsers**: an AC that the shell is supported and proven in Chromium, Firefox and WebKit (the owner's CI decision) (AC-F18-7.1 and SC-F18-3, now in the epic). Safari's Tab gap is fixed in the app (managed focus order), not left to the browser.
8. **Where AC-F18-3.1 and 3.2 are proved**: each screen's PR proves its own, plus the shell-level run over every registered place (plan D11).
9. **Visuals**: the extra phone, tablet and About shots are listed in the epic. The epic's table still showed four at the latest pull, so the spec's Visuals section lists them until it does.
10. **Consistent names (#129)**: settle the names in the issue against the walkthrough's labels; no separate list exists.

## Open decisions for the owner (story 8, 2026-12-17)

Numbered so they can be answered by number; each has a recommendation. Story 8 is not built until these are answered and the epic has its ACs.

- **D17. Epic first.** The story's ACs (8.1 to 8.15) are proposed here; per principle III the epic #123 must carry them before tasks are synced. Recommend: add them to the epic as written (the PO or owner edits the epic; ids 8.1 to 8.15 are then permanent). Also: the first comment on #679 ("no sample data") is superseded by the second (D16: yes); recommend deleting or striking it so the issue reads one way.
- **D18. Where the sample choice lives.** Recommend: in the browser tab's session storage, not in the address, so a copied link never opens in sample data, a reload keeps it, and closing the tab drops it. The alternative is a `sample=1` place parameter (bookmarkable, but every link and Back entry then carries it).
- **D19. Read-only or play-with-it.** Recommend read-only: every write answers that it is sample data. The alternative lets snooze and hide work in memory; it is more convincing but needs every write route to have a memory path and invites "did that save?". Not recommended for v0.1.
- **D20. Size of the sample.** Recommend one scenario (`default`, both platforms), trimmed to about a dozen open PRs plus a few closed ones and two weeks of history so Focus (each reason and Critical), the Full queue, History and Team health all have something real-looking; the pack is under 150 KB and `check:budgets` holds it.
- **D21. A new section.** Recommend a server section `sample` (tier 7, below `service`) with ADR-0024, because it must build the read services over an in-memory database and no existing section may depend on ranking, focus, activity and metrics together. The alternative, putting it in `service`, makes the composition root own a feature.

## Open questions

None for the owner on user stories 1 to 7. The ten questions this spec carried were answered by the PO (see Decisions). The epic's own open question (minimum width) was decided earlier: fluid down to 360 px (full review on a phone was dropped by the owner on 2026-12-17). The epic carries the new ACs (3.6, 3.7, 3.8, 7.1) and SC-F18-3; only the extra visuals (decision 9) are not in its table yet.
