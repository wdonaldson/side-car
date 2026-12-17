# Feature Specification: F03 Focus

**Feature Branch**: `f03-focus` (the planning PR is `f03-focus-plan`)

**Created**: 2026-12-17

**Status**: Specified and approved at both gates (PO review on PR #572, 2026-12-17); **paused** by the owner until real PRs show in the queue (see [tasks.md, Paused](tasks.md#paused)). Nothing is built: `focus` has no code yet, only its row in `sections.json`; tasks are not yet sub-issues

**Input**: Epic #4, pulled with `/speckit-github-pull 4`

## Source *(mandatory)*

- **Epic**: [#4](https://github.com/wdonaldson/side-car/issues/4), pulled 2026-12-17 (snapshot in `github/`)
- **Milestone(s)**: M1 (reasons: requested, owner, mentioned, yours; Critical; the screen), M2 (snooze, Not me), M3 (raised by auto-review), M4 (slots, follow-ups, away), M5 (learning mode, not planned: question 6)
- **Walkthrough**: [`#tab=focus`](../../docs/learn/review-queue.html#tab=focus), [`#tab=focus&ff=owner&at=.fsum`](../../docs/learn/review-queue.html#tab=focus&ff=owner&at=.fsum), [`#tab=focus&away=1`](../../docs/learn/review-queue.html#tab=focus&away=1), [`#tab=settings&scope=global&stab=focus`](../../docs/learn/review-queue.html#tab=settings&scope=global&stab=focus)
- **Plan, data model, tasks**: [plan.md](plan.md), [data-model.md](data-model.md), [tasks.md](tasks.md). The epic's Execution block and the board status are not written yet: they wait for the PO's approval of this plan.
- **Built already**: the section's row and its tier in [`sections.json`](../../sections.json) (`focus`, tier 6), the `FocusReason` extension point (contract 1.0.0, a declaration with no implementation), the criteria engine's catalogue, operators, compiler, explainer and floors and the nine built-in `urgency` criteria in [`packs/builtin.json`](../../packs/builtin.json) (F17, merged in part), the shell's route, `ScreenRegistration`, shortcut table, `ConfirmDialog` and `Toast` (F18), the Full queue's read port and scorer (F02), the change-event log with `snooze.woke` and `clock.tick` kinds (F01), and the `focus` table names in the F00 data model. **Not built**: every Focus table, the read model, the reasons, the screen and its API.

## Constitution check *(mandatory)*

- **I. An approval means a person read the change**: a Focus card never approves. It offers Review, which opens the review where Approve unlocks only after every file is viewed (AC-F03-6.1). No bulk, no key, no menu on a card approves.
- **II. AI is advisory**: the "Raised by auto-review" reason shows the top finding labelled "AI suggestion, may be wrong" and the AI state on every card (findings, none, not run, skipped with the reason; never "clean"). AI may put a PR in Focus or in Critical (the urgency criterion "High-severity AI finding on a high-risk PR" reads `ai.highestSeverity`); it never lowers a risk tier, never removes a PR from Focus, and no AI fact feeds a snooze or hide decision.
- **III. GitHub holds the scope; the loop closes there**: the ACs below are the epic's, with its IDs and wording. Where the epic and its sub-issues disagree (the "handled list", Critical height, learning mode), the spec lists a question and the epic wins until the owner edits it. Every task is a sub-issue once the PO approves.
- **IV. Nothing posts without a click**: Focus's server has no write port. Every change on a platform (a reply, a reviewer change, Merge or Auto-merge, Re-run, Nudge, Route to backup) is sent from the UI through `actions` with an action id minted for that click, and reviewer changes, merges and nudges confirm first with what is posted and who sees it. Snooze, hide, away, follow-ups and the review-slot count are local state: they change nothing on a platform, and a request-log proof over the mocks shows no write when a request arrives while away (AC-F03-6.6).
- **V. Safe by construction**: titles, mention text, comments and AI findings shown on a card are untrusted text: rendered as text, truncated, never as markup, never logged, never able to change a criterion, a setting or an action. Nothing here stores or shows a credential; the expiring-credential item shows a source name and a date.
- **VI. Both platforms or it isn't done**: every reason and every action is proven over both mocks. Where the platforms differ (CODEOWNERS versus required-reviewer branch policies, Merge versus Complete, auto-merge versus auto-complete, work-item priority, re-running checks) the Platform notes name the concept and say what the card shows when a platform lacks it.
- **VII. Built to grow**: urgency criteria and the membership of every reason are **data** over the criteria engine ([ADR-0014](../../docs/adr/0014-criteria-engine.md)), edited in Settings, versioned, and resolved through the scope cascade (AC-F03-6.8). A reason's icon, tag, card and actions are code (the `FocusReason` extension point). A new reason is a new registration plus its criteria. Question 1 records how this reads against ADR-0014's "Focus reasons stay code".
- **VIII. Calm by default**: Critical is static (no rotation, no animation), every item is shown, and above 5 it warns that the criteria are too loose. Cards are icons and tags with tooltips, never sentences; section headers are a title and a count; a reason the active filter implies is not repeated. Notifications for Now-level items are F15's and off by default. A criterion that cannot be evaluated leaves the PR out and says why in the popover.
- **IX. Evidence over assertion**: every AC and both success measures have a planned proof ([plan.md](plan.md#proof-for-every-ac)); screenshots come from the running app on fixture data.
- **X. Proven by section** and **XI. Transparent by default**: `focus` is its own section (tier 6, `prdash:focus`) with a test-first unit suite (reasons, urgency order, snooze wake) and a proof suite in `e2e/focus`. Snooze, hide, away, follow-ups and each Route are Activity entries with the click that caused them; a snoozed PR is also a History interaction (`snoozed`).
- **XII. Every screen, every device**: Focus, its menus, the Away banner and the Settings panel are built from the shared primitives and proven at 390, 768 and 1440; the reason tiles are a scrollable chip row at 390; touch targets are at least 44 px; Critical rows wrap, they do not clip (UX-22).

## Visuals *(mandatory for anything a user sees)*

| View | What it shows |
|---|---|
| ![Focus overview](../../docs/visuals/F03-focus/focus-overview.png) | Focus: Critical first, then "Other items that need you" with the five reason blocks. Deep link `#tab=focus`. |
| ![A reason block selected](../../docs/visuals/F03-focus/focus-filter-owner.png) | A reason block selected (You own these paths): the list shows only that reason. Deep link `#tab=focus&ff=owner&at=.fsum`. |
| ![Why is this here](../../docs/visuals/F03-focus/focus-why-here.png) | "Why is this here?" opened on a card. Deep link `#tab=focus&why=1&at=details.whyhere`. |
| ![Snooze menu](../../docs/visuals/F03-focus/focus-snooze-menu.png) | Snooze until an event. Deep link `#tab=focus&menu=s2&at=.fsel`. |
| ![Not me menu](../../docs/visuals/F03-focus/focus-not-me-menu.png) | Not me: hand off, decline, ask for help, remind me. Deep link `#tab=focus&menu=n2&at=.fsel`. |
| ![Your PRs](../../docs/visuals/F03-focus/focus-your-prs.png) | Your PRs: each need as a pill, with Merge only when the platform allows it. Deep link `#tab=focus&at=.fsec`. |
| ![Away mode](../../docs/visuals/F03-focus/focus-away.png) | Away mode banner. Deep link `#tab=focus&away=1`. |
| ![Settings, Focus and urgency](../../docs/visuals/F03-focus/settings-urgency.png) | Settings → Focus and urgency: the Critical criteria, thresholds and urgency. Deep link `#tab=settings&scope=global&stab=focus`. |

The acceptance criteria win where a picture differs. Retake with `scripts/shoot-visuals.sh docs/visuals/F03-focus`.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See only what needs me, critical first (Priority: P1)

A reviewer opens the app and lands on Focus. Critical is first: every PR (and system problem) that meets an urgency criterion, as compact rows. Below it, "Other items that need you", with five large reason blocks that filter the list, then the cards. Each card says why it is there; none offers Approve.

**Why this priority**: Focus is the screen users land on. Most reviewers do not need a triage queue; they need the few things that are theirs now, and one or two clicks to finish each.

**Independent Test**: on the fixture set open `#tab=focus`; read Critical and Other; press `2` and then `2` again; hide a Critical row for an hour; compare the count in the top nav with the page; press `j`, `k` and `enter` through the Critical rows and the cards.

**Acceptance Scenarios** (IDs from the epic; never renumber):

- **AC-F03-1.1** **Given** fixture data, **when** the user opens Focus, **then** the page shows Critical first, then "Other items that need you" with the five reason blocks, then the cards, and no PR appears without a reason.
- **AC-F03-1.2** **Given** PRs that meet urgency criteria, **when** Focus renders, **then** every one is listed under Critical (no fold, no rotation, no animation), sorted Now, Today, Soon, then score.
- **AC-F03-1.3** **Given** more than 5 items meet the criteria, **when** Critical renders, **then** it warns that the criteria are too loose and links to Settings → Focus and urgency.
- **AC-F03-1.4** **Given** a PR is in Critical, **when** Other renders, **then** that PR is not repeated, and the reason block counts cover Other only.
- **AC-F03-1.5** **Given** the user clicks a reason block or presses `1`–`5`, **when** the list updates, **then** only PRs with that reason are shown; clicking it again (or "Show all") shows all; the blocks stay pinned while the list scrolls.
- **AC-F03-1.6** **Given** an item's "1h", **when** clicked, **then** the item hides for an hour and returns if it still meets a criterion.
- **AC-F03-1.7** **Given** each urgency criterion switched on, **when** a fixture PR starts or stops meeting it, **then** the PR enters or leaves Critical on the next evaluation.
- **AC-F03-1.8** **Given** a credential expiring within the threshold for a source with PRs that need the user, **when** Focus renders, **then** a system item links to Settings → Credentials for that scope.
- **AC-F03-1.9** **Given** the Focus count in the top nav, **when** compared with the page, **then** it equals Critical plus Other.

---

### User Story 2 - See every PR that touches paths I own (Priority: P1)

A code owner sees every PR that changes paths they own, even when nobody requested them directly, with the rule that made it theirs.

**Why this priority**: ownership is how a team's PRs find the right reviewer; without it a code owner depends on someone remembering to ask.

**Independent Test**: open a fixture PR that changes a file owned by the user's team under overlapping CODEOWNERS rules, and an Azure DevOps PR under a required-reviewer path policy; read the card.

**Acceptance Scenarios**:

- **AC-F03-2.1** **Given** a GitHub CODEOWNERS file with overlapping rules, **when** a PR changes a file, **then** the last matching rule decides ownership and team membership is resolved.
- **AC-F03-2.2** **Given** an ADO required-reviewer branch policy with a path filter, **when** a PR changes a matching path, **then** the user (directly or through a group) is an owner.
- **AC-F03-2.3** **Given** an owned PR, **when** its card renders, **then** it shows the rule, path pattern, "via" team or group, and the number of owned files.

---

### User Story 3 - Answer a mention without opening the PR (Priority: P1)

Anyone sees where someone @mentioned them (or a team they are in) and can reply from the card.

**Why this priority**: an unanswered mention is a person waiting; a reply from the card closes it in one step.

**Independent Test**: open a fixture PR with an unanswered mention of the user; read the card; send a reply; check the thread on the mock platform and that the reason is gone.

**Acceptance Scenarios**:

- **AC-F03-3.1** **Given** an unanswered @mention of the user or their team, **when** Focus renders, **then** the card shows the comment, author, age and location.
- **AC-F03-3.2** **Given** the user replies from the card, **when** they send, **then** the reply posts to the right thread on that platform and the mention reason disappears.

---

### User Story 4 - See what my own PRs need from me (Priority: P1)

An author sees, in a Your PRs section after the PRs of others, what each of their PRs needs: replies waiting, failing checks, a merge conflict, changes requested, ready to merge, or waited past the SLA with no review.

**Why this priority**: an author blocking their own PR is the cheapest delay to remove.

**Independent Test**: on the fixture set read each need pill on the user's own PRs on both platforms; confirm Merge or Complete appears only where the platform says the PR can merge.

**Acceptance Scenarios**:

- **AC-F03-4.1** **Given** the user's own PRs, **when** each has replies waiting, failing checks, a conflict, changes requested, is ready to merge, or waited past the SLA with no review, **then** "Your PRs" shows each need as a pill.
- **AC-F03-4.2** **Given** the platform says a PR can merge, **when** its card renders, **then** Merge / Complete is offered; otherwise Auto-merge / Auto-complete is offered; both confirm before acting.

---

### User Story 5 - See what my auto-review raised (Priority: P1)

A reviewer sees PRs their auto-review raised, with the top finding labelled as a suggestion.

**Why this priority**: auto-review is only worth its cost if what it finds reaches the person who can act on it, without hiding that it may be wrong.

**Independent Test**: on a fixture PR whose latest run is marked raised under the scope's threshold, read the card.

**Acceptance Scenarios**:

- **AC-F03-5.1** **Given** a run marked raised under its scope's threshold, **when** the card renders, **then** it shows the top finding by severity labelled "AI suggestion, may be wrong", with file:line, model, age and "+N more".

---

### User Story 6 - Keep my load under control (Priority: P2)

A busy reviewer snoozes until something happens, hands off what isn't theirs, keeps their review load under a cap, and goes away without losing track, handing requests to a backup with one click each.

**Why this priority**: it makes Focus sustainable for the people with the most requests; the first five stories work without it.

**Independent Test**: snooze a PR until the author pushes and push on the mock; hand a PR to a teammate and read the confirmation; reach the slot cap; start away mode and send a new request on the mock.

**Acceptance Scenarios**:

- **AC-F03-6.1** **Given** any Focus card, **when** it renders, **then** it has no Approve action; it offers Review.
- **AC-F03-6.2** **Given** any fixture card, **when** the user hovers, focuses or taps its reason icons or score, **then** a popover lists every reason, every urgency criterion met, the top ranking signals and the scope its settings come from.
- **AC-F03-6.3** **Given** the user snoozes until the author pushes, checks pass or someone replies, **when** exactly that event happens, **then** the PR returns; bot and pipeline comments never wake it; Undo appears in the toast.
- **AC-F03-6.4** **Given** Not me → hand off, decline or ask for help, **when** chosen, **then** a confirmation says what is posted and who sees it, and on confirm the platform's reviewers update correctly on both platforms.
- **AC-F03-6.5** **Given** the review-slot cap (default 5) is reached, **when** a new request arrives, **then** the header shows the cap and the request suggests the lowest-load teammate.
- **AC-F03-6.6** **Given** away mode with a named backup, **when** a new request arrives, **then** nothing is changed on the platform: the request is held in an Away list, nothing counts against the user's SLA or load, and each held request offers a one-click "Route to <backup>?" that posts the reviewer change only when clicked (constitution IV). "I'm back" ends away mode and shows what arrived.
- **AC-F03-6.7** **Given** Focus, **when** `j`/`k`/`enter`/`s`/`d`/`esc`/`1`–`5` are pressed, **then** each does what the footer says, and Critical rows are part of the `j`/`k` ring.
- **AC-F03-6.8** **Given** thresholds or criteria overridden for one project, **when** Focus evaluates its PRs, **then** the overrides apply there only.
- **AC-F03-6.9** **Given** a Focus filter or queue view, **when** cards render, **then** reasons are icons or tags with tooltips and accessible labels, a reason implied by the active filter is not repeated, and no section shows explanatory sentences (title and count only).

---

### Edge Cases

From the epic:

- A PR with every reason shows them all on one card, filed under each matching block (so the five tile counts can add up to more than the Other list).
- A PR leaves Focus as soon as no reason applies (the mention answered, the review submitted).
- Snooze "until checks pass" on a PR whose checks never run: it returns at the next business day 9:00 and says why.

Added by this spec (none changes an AC):

- **Nothing is connected, or nothing needs the user**: Focus shows an empty state that names the cause and offers a way out (Open Settings; or Full queue), never a blank page (AC-F18-3.4).
- **The user's identity is unknown on a source** (the directory has not linked their account): reasons that depend on "me" are `unknown` for that source's PRs, and Focus says which source cannot tell who the user is, with a link to Settings.
- **A team or group cannot be read** (no `read:org` scope, no group access): team requests, team mentions and team ownership are `unknown` for that platform, and the reason's tooltip says so (the directory's degraded-feature notes).
- **A snoozed PR becomes urgent**: it appears in Critical; Critical is not subject to snooze (question 4).
- **A snoozed, hidden or held PR is merged or closed**: its row ends silently; nothing returns.
- **The app was closed when the wake event happened**: wake is evaluated from the event log when the app starts, in order, so the PR is back at the next open.
- **Away mode while a credential is expiring**: the system item stays in Critical; away holds new review requests only.
- **Route to backup for a person with no account on that platform**: the button is disabled with the reason; nothing is posted.
- **A fact the cache does not hold yet** (risk, replies waiting, approvals needed, the AI state: F02 plan D5a): the card says "not known", the reason that needs it does not match, and the PR may be absent from a reason for that cause alone; Focus counts those PRs and says so (FR-021).
- **A draft PR with the setting off**: it does not exist for Focus, including the user's own drafts (FR-022).
- **Stale or partial sync**: Focus shows the cached list with the shell's sync notice above it (what is missing and what to do); a criterion that needs a fact the cache lacks is `unknown`, not false.
- **A criterion stored by the user no longer validates**: F17 disables it and flags it in the editor; Focus drops it, keeps working, and the Why popover does not list it.
- **Hostile text** in a title, mention, comment or finding is shown as plain text, truncated (excerpts at 280 characters), never interpreted.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Focus MUST be the screen the app opens on, and MUST list only PRs (and system problems) that need the user: Critical, then Other items (PRs by others first, then the user's own under Your PRs), with five reason blocks above Other. No PR appears without a reason or an urgency criterion that applies.
- **FR-002**: Membership of every reason MUST be decided by the criteria engine: one or more enabled `view` criteria whose `then.section` is `focus.<reason>`, evaluated at the PR's repo scope. Focus MUST NOT decide membership in code; it presents it (icon, tag, card, actions).
- **FR-003**: Critical MUST list every PR that meets an enabled `urgency` criterion, plus the system alerts the registered `SystemAlertSource`s return, sorted Now, Today, Soon, then score; it MUST be static (no rotation, no animation), MUST NOT hide items behind a fold, and MUST warn above `focus.criticalWarnAt` items (default 5) with a link to the criteria.
- **FR-004**: Other MUST NOT repeat a PR shown under Critical; the five reason blocks MUST count Other only, filter on click or `1`–`5`, toggle off on a second click, stay pinned while the list scrolls, and ride in the address (`ff`).
- **FR-005**: A card MUST show every reason that applies as an icon or a tag, with a tooltip (a tap popover on touch) and an accessible label; MUST omit a reason the active filter implies; MUST offer Review and Open in source; and MUST NOT offer Approve.
- **FR-006**: The score and the reason icons MUST open one popover listing every reason (with the rule that matched), every urgency criterion met, the top three ranking signals and the scope its settings come from, built from the same `Trace` the criteria engine returns (AC-F17-2.1).
- **FR-007**: Focus MUST register its keys in the shell's one shortcut table: `j`/`k` move through Critical rows and then cards, `enter` opens the selected one, `s` snoozes, `d` opens Not me, `esc` closes the innermost menu, `1`–`5` filter; a key MUST NOT act while a button, link or field has focus.
- **FR-008**: Snooze MUST offer: until the author pushes, until checks pass, until someone replies to me, for 4 hours, until tomorrow 9:00 (the business-day clock and time zone of the active-hours setting). Bot and service accounts MUST NOT wake a snooze. Undo MUST appear in the confirmation toast; there is no handled list.
- **FR-009**: "1h" on a Critical row MUST hide the item for one hour and MUST show it again when the hour ends if it still meets a criterion.
- **FR-010**: Not me MUST offer hand off (to the lowest-load teammate of the owning team), decline ("not my area"), ask someone to pair, and remind me; every one that changes the PR MUST confirm what is posted and who sees it before it acts, through `actions`.
- **FR-011**: The header MUST show reviews in progress (a file viewed or a draft comment) against a personal cap (`focus.reviewSlotCap`, default 5); at the cap a new request MUST suggest the lowest-load teammate.
- **FR-012**: Away mode MUST be started from the Focus header with a duration and a backup, MUST change nothing on a platform when requests arrive, MUST hold new requests in an Away list that counts nowhere, MUST offer "Route to <backup>?" per held request that posts only on that click, and MUST show a banner with "I'm back" that ends it and lists what arrived.
- **FR-013**: "Remind me" (from Not me, or added by the user) MUST create a follow-up listed with Open and Done.
- **FR-014**: The Focus count MUST be one number, Critical plus Other (the Your PRs section is part of Other; requests held in the Away list are in neither), served by one route and the live channel, so the top nav and the page cannot disagree.
- **FR-015**: Every platform write from a Focus card MUST go through `actions` with a click-minted action id; the Focus section MUST hold no write port, and a test over the mock platforms' request logs MUST show no write from a render, a sync, a snooze wake or an incoming request.
- **FR-016**: Focus MUST work for GitHub and Azure DevOps PRs in one list; each platform's own word is used where it matters (Merge, Complete; Auto-merge, Auto-complete); a concept one platform lacks is `unknown` and says so.
- **FR-017**: Snooze, hide, away, follow-up and routed-request state MUST be local, owner-scoped, and recorded in Activity with the click that caused it; no PR text, comment text or credential is logged or written to the Activity log.
- **FR-018**: At 390 px the reason blocks MUST be a scrollable chip row, Critical rows and card actions MUST wrap, and every target MUST be at least 44 px.
- **FR-019**: AI state MUST be shown on every card as exactly one of findings (with counts), no findings, not run, queued, reviewing, or skipped with its reason, never "clean"; a raised-by-auto-review card MUST label the top finding "AI suggestion, may be wrong".
- **FR-021** (amended 2026-12-17, F02 plan D5a): Focus MUST NOT guess a fact the cache does not hold. Where the queue's adapter marks a fact `unknown` (the risk tier, replies waiting, commits since the user last reviewed, approvals needed, mergeability, the AI state), a card shows "not known" with the queue's own cause words, never zero, never a good state and never a count that includes it; a reason or urgency criterion that needs an unknown fact does not match that PR (a criterion matches only on true), and the tile's hint and the Why popover say how many PRs were left out and why.
- **FR-022** (amended 2026-12-17, epic #3 AC-F02-1.5): Focus MUST leave out what the Full queue hides. While "Show draft PRs" is off (the default), no draft PR is a Focus candidate, whoever opened it: it is in no Critical row, reason block, tile count, Your PRs list, filter or the Focus count, and Focus says how many drafts are hidden. When the setting is on, a draft is listed with a "Draft" tag and never counts as ready to merge. The setting is the queue's; Focus reads it and has no copy.
- **FR-020**: Building Focus from 500 candidate PRs MUST add less than 20 ms to the criteria engine's own evaluation time (a benchmark that fails the build, as F17's does).

### Key Entities

- **Focus reason**: one of the five (`requested`, `raised`, `owner`, `mentioned`, `yours`), a code registration with an order, an icon, a tag and a card builder, whose membership is the set of PRs matched by the `view` criteria in section `focus.<reason>`.
- **Focus entry**: a derived row (never stored): a PR (or a system alert) with its matched reasons, its urgency matches, its score and the explanation behind each. Critical items and Other items are two projections of it.
- **Snooze**, **Hide**, **Follow-up**, **Away state**: the user's local state, in four small tables owned by `focus` ([data-model.md](data-model.md)).
- **System item**: a Critical row that is not a PR (an expiring credential), returned by a `SystemAlertSource` (F12 builds the credential one).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-F03-1** Critical holds 5 or fewer items on at least 90% of pilot days with default criteria. (A pilot measure, read from F14's data; the build proves that the fixture set under default criteria stays at or under 5, and that Settings shows the current count to tune it.)
- **SC-F03-2** Median time from opening the app to opening the first PR that needs you is under 15 seconds in the lab. (A lab measure; the build proves the screen is interactive within the Full queue's render budget and that `enter` on the first card opens the review in one keystroke.)

## Platform notes *(when GitHub and Azure DevOps differ)*

| | GitHub | Azure DevOps |
|---|---|---|
| Review requested of you | requested reviewers, including a requested team the user is in | reviewers and required groups on the PR; a group the user belongs to |
| You own these paths | `CODEOWNERS` (last matching rule decides; owners are users, `@org/team` or emails); needs `read:org` to resolve teams | branch policy "required reviewers" with a path filter; a group's members need group read access |
| You were mentioned | `@login` or `@org/team` in the description or a comment | `@<identity>` in a thread comment; a group mention |
| Reply from the card | a reply on the review thread, or a PR comment for a PR-level mention | a reply on the thread |
| Merge or auto-merge | Merge, or Auto-merge when branch protection requires waiting | Complete, or Auto-complete |
| Re-run failed checks | Actions checks only; other statuses cannot be re-run from the app | re-queue the build policy |
| Hand off, decline, ask for help | request the teammate's review, remove the user's own request; a team request cannot be removed by one member, so the card says so | add the teammate as reviewer, set the user's vote; a policy-required reviewer stays required |
| Linked incident or P1 work item | issue labels or tags only (no priority): the criterion is `unknown` for a PR with no linked item | work item priority and incident tag |
| Branch targets, stack bases | the base branch; a PR whose head is another PR's base | the target branch; same |

A fact one platform lacks is `unknown` for that platform's PRs (the criteria catalogue's `platforms` field), and the Why popover says so. Each platform's own word is shown in the action label.

## Backlog *(mandatory)*

| Issue | Slice | Milestone | ACs |
|---|---|---|---|
| #42 | Focus screen: reason tiles, cards, snooze (the issue says "handled list": the epic says there is none, question 5) | M1 | AC-F03-1.1, AC-F03-1.4, AC-F03-1.5, AC-F03-1.9, AC-F03-6.1, AC-F03-6.9 |
| #87 | Review requested of you reason | M1 | AC-F03-1.1 |
| #43 | Code owner and required-reviewer detection | M1 | AC-F03-2.1, AC-F03-2.2, AC-F03-2.3 |
| #44 | Mentions with reply from the card | M1 | AC-F03-3.1, AC-F03-3.2 |
| #45 | Your own PRs that need you | M1 | AC-F03-4.1, AC-F03-4.2 |
| #47 | Immediate action required bar with configurable criteria | M1 | AC-F03-1.2, AC-F03-1.3, AC-F03-1.6, AC-F03-1.7, AC-F03-1.8, AC-F03-6.8 |
| #88 | "Why is this here?" panel on every card | M1 | AC-F03-6.2 |
| #89 | Focus keyboard model | M1 | AC-F03-6.7, AC-F03-1.5 |
| #134 | Focus polish: menus, Critical row actions, first screen (UX review) | M1 | none of its own (question 5) |
| #97 | Snooze until an event | M2 | AC-F03-6.3 |
| #98 | Not me: hand off, decline, ask for help, remind me | M2 | AC-F03-6.4 |
| #48 | Raised by auto-review reason | M3 | AC-F03-5.1 |
| #99 | Review slots, follow-ups and away mode | M4 | AC-F03-6.5, AC-F03-6.6 |
| #96 | Learning mode for new reviewers | M5 | none; not planned (question 6) |
| #46 | Decide: "review requested by name" (closed: yes) | M1 | decided |

None of the issues above states AC IDs in its body (they pre-date the IDs); the mapping is this spec's and is repeated in [tasks.md](tasks.md). Every AC has an owner in the table. The tasks are in [tasks.md](tasks.md); the new slices they need are listed there.

## Out of scope

- **Notifications and the digest** ([F15](https://github.com/wdonaldson/side-car/issues/16)): the desktop notification for a new Now-level item is F15's and off by default. Focus publishes the change event and the count; it sends nothing.
- **The ranking itself and the Full queue screen** (F02): Focus reads the score and its top signals; it does not rank, and it does not build the queue's views.
- **The criteria editor** (F17): Focus's Settings panel lists and tunes the urgency criteria through F17's API; creating a criterion is F17's editor.
- **The review screen, the composer, the action column and every post** (F06, F07, F05): Focus opens them and calls `actions`; it builds none of them.
- **Navigation, the shortcut table, the toast and the confirmation dialog** (F18): Focus registers into them.
- **A "set aside" list of snoozed or handed-off PRs and a cap on Critical's height**: the epic says there is no handled list and that nothing may hide behind a fold (question 5).
- **Learning mode** (#96): no acceptance criteria in the epic (question 6).
- **Detecting promises such as "I'll look tomorrow" in the user's comments** (question 8).
- **Team-wide Critical or SLA breach for a team** (listed as "more options to consider" in the epic): they are new criteria in the pack, not Focus work.

## Assumptions

- The criteria engine, catalogue, explainer and the `urgency` criteria F17 built are used as they are on `main`; the built-in `focus` view criteria and one new fact are added as the plan's dependencies say.
- Until F01's read path, F04's facts and F07's conversations ship, Focus is built and proven over a development fixture provider (the same device as F17's bridge in `ranking`): it fills the catalogue's ids for mentions, ownership and threads on the fixture PRs, is registered only in the dev and e2e composition, and is retired id by id as each owner ships.
- The user is the principal; there is one person per local install (no roles, no team view: constitution VIII, "no individual rankings").
- The shell nav's badge is added by F18 (a dependency in the plan); until it lands Focus proves AC-F03-1.9 on the page and the route.
- "Business days" and "9:00" come from the active-hours and holidays settings (AC-F00-9.5), in the Global time zone.
- A "review in progress" is a PR on which the user has a viewed mark or a draft comment that is not yet submitted; F06 owns both and exposes them through a read port.

## Open questions *(new; none changes an AC id or wording)*

Each had a default the plan follows. **The PO answered all eleven on PR #572 (2026-12-17): every default was accepted as written**, and the plan needed no change beyond its status. The ruling is recorded under each question. Nothing here is open.

**PO rulings, in order:** 1 membership is data, presentation is code (T044's ADR-0014 note records it); 2 F03 adds the ten criteria after F17 T016 merges, the F17 agent adds `reviews.byOthers`; 3 Critical reads the same candidates as the Full queue and an urgency criterion is a reason on its own; 4 a hidden item with a reason stays in Other with a clock tag, and Critical ignores snooze; 5 the epic wins over #42 and #134 (no handled list, set-aside list, height cap or "start here" line); 6 learning mode (#96) gets no tasks; 7 controls waiting on F05, F07 or F15 ship disabled with a reason and their ACs stay unproven until those land; 8 "Remind me" only; 9 one backup person from the directory; 10 a review slot is a PR with a viewed mark or an unsent draft; 11 the nav `badge` is F18's and T018's nav half stays blocked on it.

1. **Reasons as data, against "Focus reasons stay code".** ADR-0014 and the constitution (VII) list Focus reasons as a code extension point; the brief for this feature asks that "what needs me" be a criterion-driven view. *Default*: both. A reason's **membership** is data: ten built-in `view` criteria in the pack, each with `then.section` `focus.<reason>` (one each for requested, raised, owner and mentioned; six for "Your PR needs you", one per need, so each need's pill is the matched criterion's label). A reason's **presentation** (order, icon, tag, card, actions) stays code, as ADR-0014 says. The ADR gets a one-line amendment note in T044. [data-model.md](data-model.md) holds the ten definitions.
2. **Who adds the ten criteria and one fact.** The pack and the catalogue are F17's. *Default*: F03 adds the ten criteria to `packs/builtin.json` in one task (T006) after F17's T016 (pack version 2) merges, touching no folder under `server/src/sections/criteria`; F17 adds one catalogue fact, `reviews.byOthers` (int: reviews and votes cast by someone other than the author), which "waited past the SLA with no review" needs. Without it the need reads `approvals.count = 0` and is wrong when someone commented but did not approve.
3. **What Critical is evaluated over.** The epic says "every PR (and system problem) that meets an urgency criterion", but a release-branch PR nobody asked the user about is not the user's fire. *Default*: the candidate set is the one the Full queue reads (open PRs that concern the user: requested, owner, mentioned, authored, team-scoped, agent PRs they own or that are unowned); Critical rows are not required to have an "Other" reason, because an urgency criterion is the reason ("red chips"). A PR in neither set does not appear.
4. **How hide, snooze and urgency interact.** The epic does not say what happens to a PR hidden for an hour while it is not in Critical, or to a snoozed PR that becomes urgent. *Default*: a hidden item leaves Critical for an hour and, when it also has a reason, stays in Other with a small clock tag ("Hidden from Critical until 14:20", with Unhide) so it does not vanish (UX-30); a PR with no reason leaves the screen until the hour ends and then returns if still urgent. Critical ignores snooze: a snoozed PR that meets an urgency criterion is shown in Critical, because snooze means "not now, nothing is wrong".
5. **Sub-issues that disagree with the epic.** #42 lists "handled list" in its title; #134 asks for a "Snoozed / Handed off list", a cap on Critical's height with "N more", and a "start here" line. The epic says "there is no 'handled list'", that "nothing may hide behind a fold", and (constitution VIII) no standing explanatory text. *Default*: the epic wins; the plan builds neither the list, the cap nor the line. It does build the rest of #134: menus that close on outside click and arrow keys (UX-16, the shared `Menu`), a click that selects a card and a selection kept across Back (UX-10), one-line compact Critical rows that wrap at 390 px (UX-22, UX-31), the "1h" control kept as the epic words it, with a clock icon and the accessible name and tooltip "Hide for 1 hour", and the marker of question 4 (UX-30). To add the set-aside list or the cap, the owner edits the epic first.
6. **Learning mode (#96, M5).** It has acceptance checks but no AC IDs in the epic, and "each Focus card says what is expected of you" is a sentence on a card (constitution VIII). *Default*: not planned and no tasks; it waits for ACs in the epic and for a design that is tooltips and the `?` overlay.
7. **Posts from a card in M1.** #44 (reply from the card) and #45 (Merge, Re-run, Nudge) are M1, while `actions` (F05, M2) and the composer (F07) are not built. *Default*: M1 builds every card and its read side; each posting control is rendered disabled with its reason ("arrives with replying") in the shell's convention until its `actions` kind and composer exist, and the tasks that wire them (T026, T029, T035) are blocked on F05 and F07 and carry the AC-tagged proofs. AC-F03-3.2, 4.2 and 6.4 are therefore proven when F05 and F07 land, not in M1.
8. **Follow-ups you promised.** The epic describes replies like "I'll look tomorrow" being listed, with no AC (the F00 integration note says "add AC or drop"). *Default*: build only "Remind me" (created by the user or from Not me) with Open and Done (T038); no phrase detection in the user's comments until the epic carries an AC.
9. **The backup for away mode.** The epic says "a named backup". *Default*: one person chosen in the Away dialog from the directory (people the user has linked on at least one source), stored with the away state; the user may change it while away. A backup with no account on a PR's platform disables that PR's Route button with the reason.
10. **Review-slot counting.** *Default*: a slot is one PR with a viewed mark or an unsent draft since the user's last submitted review of it; submitting, discarding the draft or the PR closing frees it. The count comes from `review`'s read port (F06); until it exists a fixture supplies it. The cap is a personal Global setting.
11. **The nav count.** The shell has no badge on its tabs. *Default*: F18 adds an optional `badge` to `ScreenRegistration` (a count and a live key); F03 supplies the count route. If F18 has not by T018, T018 is blocked rather than editing `web/src/shell`.

## Not in the epic, listed so they are not lost

- The epic's table has ten urgency criteria; the pack has nine (the tenth, "Access about to break", is a code `SystemAlertSource`, which F12's `expiringCredentials` provides, T020 there). AC-F03-1.7 and 1.8 are therefore proven by the nine pack criteria plus the system alert, and the settings panel lists the system alert beside them.
- The epic's "More options to consider" (a failing check on `main` the PR caused, a security fix waiting on you, a customer-escalated item, a deployment freeze, a team SLA breach) are future pack criteria, not part of this plan.
