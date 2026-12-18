# Feature Specification: F02 Full queue and ranking

**Feature Branch**: `f02-full-queue` (the planning PR is `f02-plan`)

**Created**: 2026-12-16

**Status**: Specified (planned; part of US7 is built and merged, a queue draft is parked, tasks are not yet sub-issues). The PO answered questions 5 to 9 and 11 to 15 on PR #223 (2026-12-16); the owner accepted the proposed defaults for questions 1 to 4 and 10 (recorded on epic #3 under "Owner decisions (2026-12-16)"), so no question is open.

**Input**: Epic #3, pulled with `/speckit-github-pull 3`

## Source *(mandatory)*

- **Epic**: [#3](https://github.com/wdonaldson/side-car/issues/3), pulled 2026-12-16 (snapshot in `github/`)
- **Milestone(s)**: M1
- **Walkthrough**: [`#tab=queue`](../../docs/learn/review-queue.html#tab=queue), [`#view=stale`](../../docs/learn/review-queue.html#view=stale), [`#tab=queue&sel=2&at=text:Ranking and provenance`](../../docs/learn/review-queue.html#tab=queue&sel=2&at=text:Ranking%20and%20provenance)
- **Plan, data model, tasks**: [plan.md](plan.md), [data-model.md](data-model.md), [tasks.md](tasks.md). The epic's Execution block and the board status are not written yet: the epic now carries AC-F02-1.4 and 2.4 (re-pulled 2026-12-16), and sync runs after this PR merges.
- **Built already**: History (US7) is merged in part (#210, on fixture data). A Full queue screen against a typed API is parked on the branch `f02-queue-screen` (no PR, built before this spec). [tasks.md](tasks.md) says, task by task, what is done, what is partial and what is not started.

## Constitution check *(mandatory)*

- **I. An approval means a person read the change**: the queue never approves. `a` (approve) is shown in the footer and is ignored while Approve is blocked (AC-F02-4.2); the block itself is F05's rule, which this feature only reads. Bulk approval is F08.
- **II. AI is advisory**: AI findings may add points to a PR's score and may raise it in the queue (AC-F02-2.3), never lower its risk tier or the approval bar. Every row and the breakdown show the AI state as one of findings (with counts), no findings, not run, or skipped (with the reason); the app never calls a PR "clean", and "no findings" is worded as no approval and no sign of safety.
- **III. GitHub holds the scope; the loop closes there**: the ACs below are the epic's, with its IDs and wording. Where the epic and its sub-issues disagree, or the epic is silent, the spec lists it under the open questions and the owner fixes the epic first. No sub-issue is created or changed by this plan.
- **IV. Nothing posts without a click**: the queue and History are read-only. Snooze, request changes, approve and the other keys post through `actions` (F05, M2), never from here.
- **V. Safe by construction**: PR titles, descriptions, comments and AI findings are hostile input: rendered as text, never as markup, never logged, never able to change a ranking weight or a setting. Links shown in rows are checked to be `https:` before they are made clickable.
- **VI. Both platforms or it isn't done**: every story is proven with PRs from GitHub and Azure DevOps in the same list; where the platforms differ (merge readiness, required reviewers, team and group membership) the Platform notes name the concepts.
- **VII. Built to grow**: ranking signals are a registry of pure functions (a new signal is a new entry, not an edit of the scorer); views are data; weights are settings; the queue is read through a port, so the data behind it can change without the screen noticing.
- **VIII. Calm by default**: a queue that cannot load says so and offers a retry, changes nothing, and keeps the last list on screen; an empty queue says what to do next. Nothing here notifies.
- **IX. Evidence over assertion**: every AC has a tagged proof ([plan.md](plan.md#proof-for-every-ac)); screenshots come from the running app on fixture data.
- **X. Proven by section** and **XI. Transparent by default**: `ranking` (queue, score, views, search), `directory` (teams) and `activity` (History) each have a logger namespace, a test-first unit suite and a proof suite. Weight changes, team changes and History retention pruning go to the Activity log.
- **XII. Every screen, every device**: the Full queue, History and the teams editor are built from the shared layout primitives and proven at 390, 768 and 1440; touch targets are at least 44 px; no fixed widths.

## Visuals *(mandatory for anything a user sees)*

| View | What it shows |
|---|---|
| ![Full queue, Waiting on me](../../docs/visuals/F02-full-queue-and-ranking/queue-waiting-on-me.png) | Full queue, default view "Waiting on me": ranked rows with score, risk, size, readiness, AI state and wait against the SLA. Deep link `#tab=queue`. |
| ![Why it's ranked here](../../docs/visuals/F02-full-queue-and-ranking/queue-why-ranked.png) | The action column scrolled to "Why it's ranked here": every signal with its points. Deep link `#tab=queue&sel=2&at=text:Ranking and provenance`. |
| ![Past p75 wait](../../docs/visuals/F02-full-queue-and-ranking/queue-past-p75.png) | The "Past p75 wait" attention view. Deep link `#view=stale`. |

The folder also holds History shots, taken for the History work. The PO decided (question 12) that the epic lists them too; the PO edits the epic's table.

| View | What it shows |
|---|---|
| ![History list](../../docs/visuals/F02-full-queue-and-ranking/history-list.png) | History: closed PRs the user took part in, newest first (`history-list.png`). |
| ![History filtered](../../docs/visuals/F02-full-queue-and-ranking/history-filtered.png) | History filtered by outcome, source, repo or date (`history-filtered.png`). |
| ![History read-only detail](../../docs/visuals/F02-full-queue-and-ranking/history-readonly.png) | A closed PR opened read-only with the user's own comments, votes and the AI findings as they were (`history-readonly.png`). |
| ![History on a phone](../../docs/visuals/F02-full-queue-and-ranking/history-phone.png) | History on a phone (`history-phone.png`, and `history-phone-detail.png` for the detail pane). |
| ![History on a tablet](../../docs/visuals/F02-full-queue-and-ranking/history-tablet.png) | History on a tablet, with the detail as a drawer (`history-tablet.png`). |

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See every PR waiting on me, best first, and jump to the next (Priority: P1)

A reviewer opens the Full queue and sees every PR waiting on them across both platforms, best first, with what they need to decide whether to open it. Pressing `n` selects the next one.

**Why this priority**: waiting time, not reading time, drives review latency, and the tail matters most. One ranked list and one "next PR" action is the product.

**Independent Test**: load the fixture set (50 PRs across 3 GitHub orgs and 2 Azure DevOps projects), open the queue, read the order and the rows, press `n` from another view.

**Acceptance Scenarios** (IDs from the epic; never renumber):

- **AC-F02-1.1** **Given** fixture data with 50 PRs across 3 GitHub orgs and 2 ADO projects, **when** the user opens Full queue, **then** "Waiting on me" lists exactly the PRs waiting on them, sorted by score descending.
- **AC-F02-1.2** **Given** any view, **when** the user presses `n`, **then** the top PR of "Waiting on me" is selected and its action column shown.
- **AC-F02-1.3** **Given** each row, **when** it renders, **then** it shows score, title, platform, repo and number, ↗ open in source, author (agent and directing human), risk, size, merge readiness, AI state and waiting time against the SLA.

**Added to the epic on 2026-12-16** (PO decision, question 5; re-pulled into `github/`, so it is the epic's own id and wording). The tie order had been a rule without an id:

- **AC-F02-1.4** **Given** two PRs with the same score, **when** the queue is sorted, **then** the one that has waited longer comes first, then the lower number, and the order is the same on every render.

**Added to the epic on 2026-12-17** (owner decision D13; re-pulled into `github/`). A draft is between the person who opened it and their CI, so it asks nothing of the team yet:

- **AC-F02-1.5** **Given** draft PRs in the cache, **when** the setting "Show draft PRs" is off (the default), **then** no queue view, count, search result or "next PR" includes a draft, whoever opened it, and the queue says how many are hidden; **when** it is turned on in Settings, **then** drafts are listed with a "Draft" label and are never in "Ready to merge" or the fast path; **and when** a draft is marked ready for review, **then** it joins the queue at the next sync. Both platforms.

---

### User Story 2 - Understand why a PR is ranked where it is (Priority: P1)

For the selected PR the reviewer opens "Ranking and provenance" and sees every signal that contributed, with its points. They add up to the score.

**Why this priority**: a ranking nobody can explain is not trusted, and an untrusted ranking is ignored.

**Independent Test**: select a fixture PR, read the breakdown, add the points; change a weight and read it again.

**Acceptance Scenarios**:

- **AC-F02-2.1** **Given** a selected PR, **when** the user opens "Ranking and provenance", **then** every signal that contributed is listed with its points, and the points sum to the score.
- **AC-F02-2.2** **Given** a ranking weight is changed in Settings, **when** the queue re-renders, **then** scores and order update and the breakdown reflects the new weight.
- **AC-F02-2.3** **Given** AI findings on a PR, **when** it is ranked, **then** they can add points (raise) but never reduce the risk tier (principle II).

**Added to the epic on 2026-12-16** (PO decision, question 5; re-pulled into `github/`). The default p75 had been a rule without an id; it is **24 working hours, a Global setting** (`ranking.defaultP75Hours`). "Working hours" are defined by the active-hours setting (AC-F00-9.5: Mon to Fri, 06:00 to 20:00 by default, in the Global time zone), unless F14 overrides how waiting time is measured.

- **AC-F02-2.4** **Given** a PR whose team has no p75 yet (a new team) or that belongs to no team, **when** it is ranked, **then** it is held to the Global default p75 (24 working hours unless the setting is changed) and its breakdown says so.

---

### User Story 3 - Switch views without building queries (Priority: P2)

A lead switches between views: my queue (waiting on me, raised by auto-review, replies waiting on me, my teams, my PRs needing action, low-risk fast path), attention (past p75 wait, unowned agent PRs, over size budget, ready to merge) and sources (GitHub, Azure DevOps, agent-authored, all open).

**Why this priority**: it turns the queue from one list into the lead's dashboard without a query language.

**Independent Test**: select each view on the fixture set and compare its count with its rows.

**Acceptance Scenarios**:

- **AC-F02-3.1** **Given** each view in the sidebar, **when** it is selected, **then** its count matches the rows it shows.
- **AC-F02-3.2** **Given** a PR past its team's p75 wait, **when** the user opens "Past p75 wait", **then** it is listed with its wait and the threshold.

---

### User Story 4 - Search and keyboard (Priority: P3)

Anyone searches across PRs, repos, work items and comments, and drives the queue from the keyboard.

**Why this priority**: it speeds a queue that already works, so it comes after it.

**Independent Test**: search for text that occurs in a title, a repo, a work item and a cached comment; press each listed key.

**Acceptance Scenarios**:

- **AC-F02-4.1** **Given** text that occurs in a PR title, repo, number, work item or a cached comment, **when** the user presses `/` and types it, **then** the matching PRs are listed.

Decisions that read this AC (PO, question 7): search covers all open PRs, not only the current view, and also matches the author; `/` focuses the top-bar search (there is no queue-local one).
- **AC-F02-4.2** **Given** the queue, **when** each listed shortcut is pressed (`j k enter n a r s x g / f h`), **then** it does what the footer says; `a` is ignored while Approve is blocked.

---

### Performance (Priority: P1)

**Acceptance Scenarios**:

- **AC-F02-5.1** **Given** 500 PRs, **when** the queue re-renders after a sync, **then** it takes under 100 ms on a 2020-era laptop.

(The epic files this under "Performance" with ID `5.1`; it has no US5 in its story list.)

Measured on the real cache (2026-12-17, #611): the server's part of a list request at 500 realistic PRs took 350 to 520 ms before the read port kept what a PR works out to, and takes about 180 ms for the first read after a start and about 50 ms when nothing changed. CI holds budgets of 1500 ms and 150 ms (`server/test/queue-500.test.ts`).

---

### User Story 6 - Teams that span platforms (Priority: P1)

A lead defines teams that span platforms, seeded from GitHub teams and Azure DevOps groups and mapped to repos, so My teams, ownership and Team health use one team model.

**Why this priority**: "my teams", the p75 each PR is held to, and ownership all need to agree on what a team is.

**Independent Test**: sync the two mocks' teams and groups, read the seeded teams, add a member and a repo by hand, sync again.

**Acceptance Scenarios**:

- **AC-F02-6.1** **Given** platform teams and groups, **when** first synced, **then** app teams are seeded from them with their members and the repos they own (CODEOWNERS, branch policies).
- **AC-F02-6.2** **Given** an app team, **when** a lead adds a member or a repo from either platform, **then** My teams, ownership facts (F17) and Team health use it; the change goes to the Activity log.
- **AC-F02-6.3** **Given** a team change on the platform, **when** synced, **then** seeded members update and manual changes are kept, with conflicts shown.

Decisions that read these ACs (PO, question 9): the teams editor is in Settings, under Teams. The app is a single-user local app, so anyone using it can edit; there is no lead role (where the ACs say "a lead", read "the user"). The p75 belongs to the app team, not the platform team.

---

### User Story 7 - History of closed PRs I took part in (Priority: P1)

A reviewer opens a History view of closed PRs they took part in through this app (merged, closed, completed or abandoned), so they can find what they reviewed, what they said and what the AI found, without seeing every PR ever closed. (Owner's decision, 2026-12-16.)

**Why this priority**: closed work leaves the queue, and the reviewer still needs to find it.

**Independent Test**: close fixture PRs the user did and did not interact with; open History; reopen one on the platform.

**Acceptance Scenarios**:

- **AC-F02-7.1** **Given** a PR the user interacted with through this app (reviewed or viewed a file, commented or replied, approved, voted or requested changes, merged, closed or abandoned it, ran an AI review, or snoozed, pinned or assigned it), **when** it is merged, closed, completed or abandoned on GitHub or Azure DevOps, **then** it leaves the queue and appears in History with its final state, when it closed, and what the user did. Closed PRs the user never interacted with through the app never appear.
- **AC-F02-7.2** **Given** History, **when** opened, **then** it lists newest first, filters by outcome (merged, closed/abandoned), source, repo and date, searches by title, and opens a PR read-only with the user's own comments, votes and the AI findings as they were.
- **AC-F02-7.3** **Given** a PR in History, **when** it is reopened on the platform, **then** it returns to the queue; History entries are kept for a retention period (setting, default 180 days) and History never causes polling: a closed PR's final state is fetched once.
- **AC-F02-7.4** **Given** phone, tablet and desktop, **when** History is shown, **then** it uses the shared layout and works the same on both platforms.

---

### Edge Cases

- A PR whose repo belongs to no team, or whose team has no p75 yet, is held to the Global default p75 (24 working hours) and the breakdown says so (AC-F02-2.4).
- Two PRs with the same score: the one that has waited longer comes first, then the lower number; the order never flickers between renders (AC-F02-1.4).
- A draft PR: hidden from every view, count, search and Next PR by default, with one line saying how many are hidden; with "Show draft PRs" on it is listed with a "Draft" label, scored like any PR, and never in Ready to merge or the low-risk fast path. It joins the queue at the sync that sees it marked ready (AC-F02-1.5). Neither platform's PR record says when it became ready, so its wait is counted from the user's review request, or from the PR's opening, not from the moment it left draft.
- A row whose link is not an `https:` address shows no link.
- A branch with no required checks: the checks line is met ("none required"), not unknown and not a failure, so a PR with nothing required and nothing else in the way is ready to merge (F05, AC-F05-1.1). What the platform did not say is the other case: when the rules for the branch cannot be read, the checks and approvals are "not known" with the cause, the row says so, and the PR is never in Ready to merge on that account.
- A PR leaves the view while it is selected (merged, snoozed, re-ranked into another view): the details pane says it is no longer in this view and offers to go back; nothing is selected silently.
- An AI review that is skipped (size limit, cost cap, policy) shows the reason in the row, not a blank.
- The user's search matches nothing: the list says so, names what was searched and offers Clear; it is not mistaken for an empty queue.
- A source that is offline or rate limited: rows from it stay, marked with the data's age (F01's Synced chip), and the rest of the queue is unaffected.
- A PR closed while the user had it open in the queue: it leaves the queue on the next sync, and it appears in History only if the user interacted with it (AC-F02-7.1).
- A reopened PR returns to the queue and leaves History (AC-F02-7.3); its earlier interactions are kept.
- 500 PRs in a view: the list stays responsive (AC-F02-5.1) and keyboard focus is never lost on re-render.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The Full queue MUST show, for the signed-in reviewer, every open PR waiting on them from every connected source, sorted by score descending; ties sort by waiting time (longer first), then by number.
- **FR-002**: A PR's score MUST be the sum of weighted signals; each signal MUST be listed with its points in "Ranking and provenance", and the points MUST sum to the score. The signals are: age relative to the team's p75 pickup time; blocking other PRs (a stack, or a PR another names as a dependency); the user is a required reviewer or code owner; replies waiting on the user; checks state; size (a penalty above the size budget); agent-authored with no owner; AI risk or raised; new commits since the user's review.
- **FR-003**: Weights MUST be Global settings in v0.1 (a per-scope cascade comes later) with defaults, read only through the settings resolver; changing one MUST re-rank the queue and its breakdowns. The score MUST be a pure function in the `ranking` section.
- **FR-004**: AI findings MAY add points and MUST NOT lower a PR's risk tier or the approval bar. The AI state MUST be shown on every row and in the details, as findings, no findings, not run, or skipped with its reason.
- **FR-005**: The queue MUST offer the views My queue (waiting on me, raised by auto-review, replies waiting on me, my teams, my PRs needing action, low-risk fast path), Attention (past p75 wait, unowned agent PRs, over size budget, ready to merge) and Sources (GitHub, Azure DevOps, agent-authored, all open), each with a count equal to the rows it shows.
- **FR-006**: Each row MUST show score, title, platform, repo and number, a link to open the PR at its source, the author (and, for an agent, the directing human or "no owner"), risk tier, size, merge readiness, AI state, and the waiting time with a bar against the SLA.
- **FR-007**: Selecting a PR MUST fill the right-hand column with its header (with Open in source), the action column, its details, "Merge readiness" and "Ranking and provenance", the last two collapsed. The action column and the Merge readiness checklist are F05's: in v0.1 every action is disabled with its reason, and a readiness line the platform did not answer says "not known" with its cause, never met.
- **FR-008**: Keys: `j` `k` move, `enter` reviews, `n` next PR, `a` approve (when allowed), `r` request changes, `s` snooze, `x` select, `g` group by, `/` search, `f` Focus, `h` Team health; the footer says what each does and `a` is ignored while Approve is blocked.
- **FR-009**: Search MUST cover title, repo, number, author, work item and comment text in the cache, across all open PRs (not only the current view); `/` MUST focus the top-bar search.
- **FR-010**: A queue of 500 PRs MUST re-render after a sync in under 100 ms (on the reference laptop).
- **FR-011**: The queue MUST read through a port, so it runs on fixture data in development and tests and on the cache in the product, with no screen change.
- **FR-012**: The system MUST keep app teams that span platforms: seeded from GitHub teams and Azure DevOps groups, with members and owned repos (CODEOWNERS, branch policies), editable by the user in Settings, under Teams (a single-user local app: no lead role), kept across syncs, the p75 belonging to the app team, with conflicts shown, and written to the Activity log when changed.
- **FR-013**: History MUST list closed PRs the user interacted with through the app, newest first, filterable by outcome, source, repo and date, searchable by title, read-only, with the user's own comments, votes and the AI findings as they were; it MUST never include closed PRs the user did not interact with, MUST never poll, and MUST keep entries for a retention period (the Global setting `history.retentionDays`, default 180 days), pruning to the Activity log; its date filter MUST offer presets and a custom from and to range.
- **FR-014**: A PR reopened on the platform MUST return to the queue and leave History.
- **FR-015**: The Full queue and History MUST use the shared layout (three columns on a desktop, a drawer on a tablet, one pane at a time on a phone), with resizable columns on a desktop, and work the same for both platforms.
- **FR-016**: Each screen MUST live in its section's web folder (`web/src/sections/<section>`) and the shell registers it (PO decision, question 13).
- **FR-017**: A draft PR MUST be left out of the queue unless the Global setting "Show draft PRs" (`ranking.showDrafts`, off by default, switched in Settings, the change in the Activity log) is on; the queue MUST say how many it hides; a listed draft MUST be labelled and MUST NOT be in Ready to merge or the fast path (AC-F02-1.5).

### The views

Each view is data: a label, a group and a predicate over the same rows the list shows, so its count equals its rows (AC-F02-3.1). "Waiting on me" and "Replies waiting on me" are the owner's definitions (decision 2); the rest are the wording of the walkthrough, as the parked draft used it.

| Group | View | Predicate |
|---|---|---|
| My queue | Waiting on me | I, or a team I am in, am a requested reviewer (including a re-request after a push) and I have not responded since the last push |
| My queue | Raised by auto-review | PRs my auto-review rules flagged for me; findings stay in the app until I post them |
| My queue | Replies waiting on me | PRs with a thread where someone is waiting on my answer, and mentions |
| My queue | My teams | review requests to any team I belong to |
| My queue | My PRs needing action | my own PRs with unresolved threads, failing checks or conflicts |
| My queue | Low-risk fast path | docs, tests and dev-dependency PRs with green checks (a path rule plus a content check; AI findings never lower the risk) |
| Attention | Past p75 wait | waiting longer than the team's p75 pickup time |
| Attention | Unowned agent PRs | agent PRs with no accountable human |
| Attention | Over size budget | more changed lines than the size budget |
| Attention | Ready to merge | approvals and required checks complete |
| Sources | GitHub, Azure DevOps | all open PRs from that platform's connected sources |
| Sources | Agent-authored, All open | PRs opened by coding agents; every open PR across both platforms |

### Key Entities

See [data-model.md](data-model.md): the score is computed on read and has no table (a materialised `pr_score` is the fallback if AC-F02-5.1 fails); `search_doc` (derived index, `ranking`), `team`, `team_member`, `team_repo` (`directory`), `closed_pr` and `pr_interaction` (`activity`).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-F02-1** In the pilot lab, "find the top-priority PR" takes under 10 seconds (baseline: the native UIs).

(The epic's. It is measured in the pilot, not in CI; CI holds the proxy of AC-F02-1.2 and AC-F02-5.1.)

## Platform notes *(when GitHub and Azure DevOps differ)*

| | GitHub | Azure DevOps |
|---|---|---|
| "Waiting on me" | requested reviewer, team review request, mentioned | reviewer (required or optional), group reviewer |
| Required reviewer or code owner (signal) | CODEOWNERS, branch protection "require review from code owners" | required-reviewer branch policy matched by path filter |
| Merge readiness | required checks and reviews from branch protection or rulesets, unresolved conversations, merge conflicts | policy evaluations (build, reviewers, work items, comments), merge conflicts |
| Teams and groups seeded | organisation teams (nested), members | project and organisation groups, members (needs the Graph or identities scope) |
| Final state of a closed PR | merged, closed | completed, abandoned |
| Size | lines added and deleted per file | the changed files only, no line counts: the size is "not known, N files", adds no points and keeps the PR out of Over size budget and the fast path (#651; counting lines from the files is a later step) |
| Work item | linked issue or a configured pattern | linked work item |
| Draft | `draft` on the pull request; marked ready for review | `isDraft`; published | 

Neither platform's wording leaks into the UI: the app says "merge readiness", "required reviewer" and the neutral final states, and shows the platform's own word only where the platform is named.

## Backlog *(mandatory)*

Sub-issues of the epic today (snapshot [github/issues.json](github/issues.json)); all are M1. [tasks.md](tasks.md) splits them further and proposes the slices that are missing; none of those exists as an issue yet. The PO agreed (question 14) that #40, the L slice, is split into child sub-issues; #40 stays as the parent slice.

| Issue | Slice | Milestone | ACs | Built |
|---|---|---|---|---|
| #39 | Ranking: score and "why it's ranked here" | M1 | AC-F02-2.1 to 2.3 (and AC-F02-1.4 and 2.4) | not started (a fixture-fed breakdown is in the parked draft) |
| #40 | Full queue: views, table, keyboard flow, Next PR (parent slice; split into child sub-issues) | M1 | AC-F02-1.1 to 1.3, 3.1, 3.2, 4.2, 5.1 | partial: parked draft on `f02-queue-screen`, fixture data only, not merged |
| #41 | Search across PRs, repos, work items and comments | M1 | AC-F02-4.1 | partial: title, repo, number, author, work item match in the parked draft; comment text not built |
| #155 | Directory: app teams seeded from platform teams and groups, mapped to repos | M1 | AC-F02-6.1 to 6.3 (the issue body cited 5.1 to 5.3; the PO corrected it to 6.x and the re-pull shows it) | not started |
| #610 | Draft PRs: the setting "Show draft PRs", off by default | M1 | AC-F02-1.5 | not started |
| #192 | History view: closed PRs the user took part in | M1 | AC-F02-7.1 to 7.4 | partial: 7.2 and 7.4 on fixture data are merged (#210); 7.1 and 7.3 are not started; the issue is still open |

Not covered by any sub-issue today: AC-F02-2.2 (weights in Settings), AC-F02-5.1 as a test of its own, the real read adapter (the queue reading the cache), the interaction record behind AC-F02-7.1, the retention and reopen half of AC-F02-7.3, and the teams editor UI of US6. Prerequisites outside this feature: F01 (#35 to #38, #154: the cache, change events, identity), F04 (provenance and ownership facts), F07 (whose turn: replies waiting on me), F14 (p75), F11 (the weights and retention settings UI), F18 (the shell and its primitives, built).

## Out of scope

- Grouping and bulk actions: [F08](https://github.com/wdonaldson/side-car/issues/9).
- The review screen: [F06](https://github.com/wdonaldson/side-car/issues/7).
- The action column's contents (approve, request changes, snooze, assign): [F05](https://github.com/wdonaldson/side-car/issues/6).
- Tuning default weights from pilot data (the epic: start from the prototype's, then tune).
- Server-side platform search: search runs on the cache only.
- Writing to a platform: M2, through `actions`.

## Assumptions

- Rows are read from facts and the PR cache (F01, F04, F07, F14) through a `QueueReadPort`; until those sections are built, the dev and e2e adapter serves a fixed, fictional fixture set that carries its own order and factors. That adapter never ships enabled.
- "Me" is the person F01's directory resolves (one person across platforms).
- The p75 comes from `metrics` (F14) per team; until a baseline exists every team uses the Global default and the breakdown says so.
- Settings are read only through the resolver; `ranking` registers its keys through the registry.
- One local principal (phase 1); user-owned rows carry `owner_id`, derived scores are per owner.

## Decisions *(PR #223, 2026-12-16: the PO's answers, and the owner's acceptance of the proposed defaults)*

Questions 5 to 9 and 11 to 15 were decided by the PO. Questions 1 to 4 and 10 were proposed defaults the owner accepted, recorded on epic #3 under "Owner decisions (2026-12-16)".

1. **Default weights** (owner): start from the numbers in the walkthrough prototype (`docs/learn/review-queue.html`), on an unbounded points scale, and tune from pilot data (FR-003, T007).
2. **What "waiting on me" means** (owner; AC-F02-1.1): I, or a team I am in, am a requested reviewer (including a re-request after a push) and I have not responded since the last push. Mentions and unanswered replies are the separate "Replies waiting on me" view. The other view predicates are in "The views" below.
3. **The right column in M1** (owner; AC-F02-1.2): the PR's details, the action column (disabled with its reason until reviewing, F05), "Merge readiness" and "Ranking and provenance" (FR-007).
4. **Keys that need later features** (owner; AC-F02-4.2): `a r s x g` are shown in the footer, disabled, with the reason (for example "arrives with reviewing") (FR-008).
5. **Two rules with no AC id**: they get ids: tie order under US1 (AC-F02-1.4), the default p75 under US2 (AC-F02-2.4). The default p75 is **24 working hours, a Global setting**, with working hours as the active-hours setting defines them (AC-F00-9.5). The ids are now in the epic.
6. **Weights**: Global only in v0.1; the cascade comes later (FR-003).
7. **Search**: covers all open PRs (not only the current view) and the author; `/` focuses the top-bar search (FR-009).
8. **Epic numbering**: #155 now cites 6.x (corrected by the PO; the re-pull shows it).
9. **Teams**: the editor is in Settings, under Teams. A single-user local app, so anyone can edit; no lead role. The p75 belongs to the app team (FR-012).
10. **History in v0.1** (owner; AC-F02-7.1): ships with what M1 records (files viewed, pins, assignments); the M2 interactions (comment, approve, vote, merge, AI review, snooze) add themselves as their features land, through the recording port (T023).
11. **History retention**: Global setting `history.retentionDays`, default 180; pruning goes to the Activity log (FR-013).
12. **History visuals**: the epic lists the History shots (the PO edits it); the Visuals section lists them.
13. **Where screens live**: each screen lives in its section's web folder (`web/src/sections/<section>`) and the shell registers it. Moving History and the queue draft are tasks (FR-016).
14. **Sizes**: splitting #40 into child sub-issues is fine; #40 stays as the parent slice.
15. **History's date filter**: presets plus a custom from and to range (FR-013).

## Open questions

None. All fifteen were answered: ten by the PO, five (1 to 4 and 10) by the owner's acceptance of the proposed defaults.
