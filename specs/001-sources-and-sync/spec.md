# Feature Specification: F01 Sources and sync

**Feature Branch**: `f01-sources-sync` (the planning PR is `f01-sources-sync-plan`)

**Created**: 2026-12-16

**Status**: Specified (planned, not started: tasks are not yet sub-issues)

**Input**: Epic #2, pulled with `/speckit-github-pull 2`

## Source *(mandatory)*

- **Epic**: [#2](https://github.com/wdonaldson/side-car/issues/2), pulled 2026-12-16T22:06:15Z (snapshot in `github/`)
- **Milestone(s)**: M1 (read), M2 (write actions use the same connectors)
- **Walkthrough**: [`#view=all`](../../docs/learn/review-queue.html#view=all) and [`#tab=settings&scope=global&stab=creds`](../../docs/learn/review-queue.html#tab=settings&scope=global&stab=creds)
- **Plan, data model, tasks**: [plan.md](plan.md), [data-model.md](data-model.md), [tasks.md](tasks.md). The epic's Execution block and the board status are not written yet: that waits for the owner's review of the plan.

## Constitution check *(mandatory)*

- **I. An approval means a person read the change**: N/A here. Sync stores the changed paths and head SHAs that the viewed-file marks of F06 are keyed on, so a push after a mark is detectable (a new revision row), but F01 never approves anything.
- **II. AI is advisory**: N/A. Sync and the directory take no AI input and give none.
- **III. GitHub holds the scope; the loop closes there**: the ACs below are the epic's, with its IDs and wording. Where the epic and its sub-issues disagree, this spec lists it under [NEEDS CLARIFICATION] and the owner fixes the epic first. No sub-issue is created by this plan.
- **IV. Nothing posts without a click**: the connectors built here are read-only. The write half of the connector contract stays behind `actions` and an `ActionContext` (M2); a test proves a sync cycle makes no write call (the mock's write log stays empty).
- **V. Safe by construction**: connectors receive a `TokenSource`, never a reference or a secret file; PR titles, bodies and comments are stored but never logged and never reach an agent from here; recorded fixtures are scrubbed and checked by `check:secrets`.
- **VI. Both platforms or it isn't done**: every user story is proven on GitHub and Azure DevOps through one contract suite and the same sync tests over both mocks. Where they differ (code ownership, mentions, checks versus policies) the Platform notes name the concepts, and the neutral field is optional with a stated degradation.
- **VII. Built to grow**: connectors are registered extensions at contract 1.x; the poller sits behind the `ChangeSource` port so webhooks can replace it later (ADR-0011); a new platform adds a connector and nothing else.
- **VIII. Calm by default**: a rate limit or an offline source is a state ("partial sync, retrying at hh:mm", "stale, 3 h old"), never an error dialog. Unattended polls respect active hours through the background gate, and one catch-up poll runs when the window opens.
- **IX. Evidence over assertion**: every AC has a tagged proof ([plan.md](plan.md#proof-for-every-ac)); the Synced chip states and the Sources panel are shown by screenshots from the running app on fixture data.
- **X. Proven by section** and **XI. Transparent by default**: `connectors`, `sync` and `directory` each have a logger namespace, a unit suite written test-first and a proof suite; every cycle writes an Activity `sync` entry with its calls and rate headroom.
- **XII. Every screen, every device**: the Synced chip and the Sources panel are built from the shared layout primitives and proven at 390, 768 and 1440.

## Visuals *(mandatory for anything a user sees)*

| View | What it shows |
|---|---|
| ![Full queue, All open](../../docs/visuals/F01-sources-and-sync/queue-all-sources.png) | Full queue, "All open": PRs from GitHub and Azure DevOps in one list; the Sources group in the sidebar and the Synced chip in the top bar. Deep link `#view=all`. (The list itself is F02; F01 delivers the data, the Synced chip and the source filter's contents.) |
| ![Settings, Credentials](../../docs/visuals/F01-sources-and-sync/settings-sources.png) | Settings → Credentials at Global: every connected source with its API and git access, status and Test. Deep link `#tab=settings&scope=global&stab=creds`. (F01 delivers the source list and its discover and exclude controls; the credential references and Test are F12.) |

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Connect sources and see every PR in one place (Priority: P1)

A reviewer adds each GitHub host or organisation and each Azure DevOps organisation once. The app discovers the organisations or projects and repositories the credential can see, and every open PR it finds appears in one list with its platform badge.

**Why this priority**: nothing else in the app has data without it.

**Independent Test**: start the mock GitHub and Azure DevOps servers on the default scenario, add one source of each, and read the PR cache through the API.

**Acceptance Scenarios** (IDs from the epic; never renumber):

- **AC-F01-1.1** **Given** valid credentials for a GitHub source and an ADO source, **when** the user adds them, **then** their orgs or projects and repos are listed within 30 seconds on fixture data.
- **AC-F01-1.2** **Given** both sources are connected, **when** sync completes, **then** open PRs from both platforms appear in one list with their platform badge.
- **AC-F01-1.3** **Given** the same PR is fetched by several searches (requested, mentioned, code owner), **when** sync runs repeatedly, **then** it appears exactly once.
- **AC-F01-1.4** **Given** a GitHub Enterprise Server URL, **when** it is added as a source, **then** it syncs the same way as github.com.

---

### User Story 2 - See how fresh the data is, and sync now (Priority: P1)

The top bar says when the last good sync finished. One click runs a poll now. New events (a comment, a push, a review request) show up after the next poll, each recorded once.

**Why this priority**: ranking, Focus, auto-review and metrics all trigger on the change events this story produces.

**Independent Test**: play a fixture timeline against the mock (a comment lands, a push lands) and assert the cache and the event log after each poll.

**Acceptance Scenarios**:

- **AC-F01-2.1** **Given** a completed sync, **when** the user looks at the top bar, **then** the Synced chip shows the time since the last successful sync.
- **AC-F01-2.2** **Given** the user clicks Synced ("Sync now"), **when** a poll is not already running, **then** a poll runs immediately and the chip updates when it finishes.
- **AC-F01-2.3** **Given** a new comment on a fixture PR, **when** the next poll runs, **then** the comment appears and exactly one change event is recorded.
- **AC-F01-2.4** **Given** each event kind (opened, push, comment, mention, review requested, vote, check state, merge, close), **when** it happens on a fixture PR, **then** exactly one change event of that kind is recorded.

---

### User Story 3 - Keep working under rate limits and offline (Priority: P2)

On a slow, limited or absent connection the app keeps working from its cache and says what is stale and until when.

**Why this priority**: a reviewer on a train or behind a throttled enterprise proxy must not meet an error wall.

**Independent Test**: run the `rate-limited` and `offline` mock scenarios.

**Acceptance Scenarios**:

- **AC-F01-3.1** **Given** a source hits its rate limit, **when** sync runs, **then** that source pauses, the chip shows "partial sync, retrying at hh:mm", and other sources keep syncing.
- **AC-F01-3.2** **Given** the network is down, **when** the app starts, **then** it opens from the cache and marks the data as stale with its age.

---

### User Story 4 - Exclude what I do not want (Priority: P2)

A reviewer excludes an organisation, project or repository. It is never fetched and its PRs vanish from every view.

**Why this priority**: less noise, and fewer requests against a rate budget the reviewer shares with their other tools.

**Independent Test**: exclude a repo, run a cycle, and compare the mock's recorded requests with the repo list.

**Acceptance Scenarios**:

- **AC-F01-4.1** **Given** a repo is excluded, **when** sync runs, **then** no request is made for it (checked against recorded requests) and its PRs disappear from every view.

---

### User Story 5 - One contract, two connectors (Priority: P1)

Both connectors implement one contract and pass the same contract suite on recorded fixtures. (The epic files this under "Contract" and gives it ID `5.1`; there is no US5 in the epic's story list.)

**Acceptance Scenarios**:

- **AC-F01-5.1** **Given** recorded fixtures for both platforms, **when** the connector contract suite runs, **then** both connectors pass it.

---

### User Story 6 - The app knows who I am, across platforms (Priority: P1)

The app records who the user is on every source, and the groups and teams they belong to, and treats the same person on GitHub and Azure DevOps as one person, so "me", "my teams" and mentions work across platforms.

**Why this priority**: "requested from me", mentions, ownership and load (F02, F03, F04, F14) are wrong if "me" is wrong, especially when a project syncs through a service account.

**Independent Test**: seed two accounts with one email in the mock scenario; read the directory API.

**Acceptance Scenarios**:

- **AC-F01-6.1** **Given** a connected source, **when** it syncs, **then** the app records the user's identity there (login, id, email where available) and the groups and teams they belong to.
- **AC-F01-6.2** **Given** identities on GitHub and Azure DevOps with a matching email or a user-confirmed link, **when** shown, **then** they are one person everywhere (requests, mentions, ownership, load); unmatched identities can be linked or unlinked in Settings.
- **AC-F01-6.3** **Given** a PAT that can't read group membership, **when** syncing, **then** the app says which feature degrades and how, instead of guessing.

---

### Edge Cases

- A PR moves between repos (transfer) or a repo is renamed: it keeps its history and is not duplicated. The key is the platform's stable id; the natural key (`gh:github.com/acme/api#123`) is a label that can change (`pr.moved` event).
- A credential loses access to one org: that org shows "no access", the rest keep syncing. Its cached PRs stay readable, marked stale, and are not deleted.
- Clock skew between the machine and the platform must not drop events: cursors and event keys use platform timestamps, and each poll overlaps the previous cursor by a margin (the event log's uniqueness absorbs the repeats).
- A first sync of a large source runs over several cycles (a budget stop mid-way resumes where it left off) and never emits `pr.opened` for what it finds (`backfill`).
- A source whose host is unreachable at start-up: the app opens from the cache, and nothing blocks on the network.
- Comment and PR text is hostile input (prompt injection, markup): it is stored as text and never logged.
- A deleted or force-pushed head: the old revision row is kept with `force_push`, so a viewed mark can reset by content hash, not by SHA alone (F06).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST model a source as a GitHub host (github.com, Enterprise Cloud including data-residency hosts, or a GitHub Enterprise Server URL) or an Azure DevOps organisation (Services; Server is [NEEDS CLARIFICATION], see below), and discover the organisations or projects and repositories its credential can see.
- **FR-002**: Users MUST be able to exclude any organisation, project or repository, and an excluded scope MUST cause no request.
- **FR-003**: Sync MUST poll each source on its own schedule (Global setting, a per-source override), incrementally by platform timestamps, and MUST honour the background gate (active hours) for unattended polls while a manual "Sync now" bypasses it.
- **FR-004**: Sync MUST store, for each open PR, the PR, its reviewers and votes, threads and comments, checks and policies, iterations or head SHAs, linked work items and changed paths, and record why it is in the user's world (reviewer, team reviewer, author, mentioned, code owner).
- **FR-005**: Sync MUST append one change event per real change, keyed by platform facts, exactly once however often a poll sees it (ADR-0011); the first sync MUST mark its events `backfill`.
- **FR-006**: Each source MUST have a rate budget read from the platform's headers (GitHub `x-ratelimit-*` and GraphQL cost; Azure DevOps `Retry-After` and `X-RateLimit-*`). A source that runs out MUST pause alone, report "partial sync", and resume without failing the others.
- **FR-007**: The app MUST open from its cache with no network and mark data stale with its age.
- **FR-008**: Both connectors MUST pass one contract suite, run on every registered connector (`server/test/registered-contracts.test.ts`), over the mock platforms standing in as the recorded fixtures (ADR-0022).
- **FR-009**: The directory MUST record the user's identity (login, platform id, email where available) and group and team memberships per source; link accounts across platforms by matching email or by user confirmation; allow linking and unlinking; and say which feature degrades when a credential cannot read group membership.
- **FR-010**: No sync or directory code path MAY write to a platform, and no secret MAY enter the cache, the logs or the API.
- **FR-011**: The Synced chip MUST show the time since the last good sync, the states syncing, partial (with the retry time) and stale (with the age), and offer "Sync now".

### Key Entities

See [data-model.md](data-model.md): `source`, `scope_node`, `pull_request` and its children, `pr_involvement`, `sync_cursor`, `rate_budget`, `sync_cycle`, `change_event` and `consumer_cursor`, `platform_account`, `person`, `team`, `membership`, `repo_access`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-F01-1** A full sync of the fixture set (50 PRs, 5 orgs or projects) completes in under 30 seconds.
- **SC-F01-2** Incremental polls use under 10% of a source's hourly rate budget in steady state.

(Both are the epic's. SC-F01-2 and the existing `sync-rate-budget` budget use different numbers; see [NEEDS CLARIFICATION] 1.)

## Platform notes *(when GitHub and Azure DevOps differ)*

| | GitHub | Azure DevOps |
|---|---|---|
| Find my PRs | search `review-requested:@me`, `team-review-requested`, `author:@me`, `mentions:@me`, `involves:@me` | `searchCriteria.reviewerId`, `creatorId`; mentions are found by parsing threads |
| Threads | review threads (GraphQL) plus issue comments | PR threads with `threadContext` |
| Checks | check runs and statuses, required checks from branch protection or rulesets | policy evaluations (build, reviewers, work items, comments) |
| Revisions | head SHAs (commits on the PR) | iterations |
| Code ownership | CODEOWNERS, last matching rule wins; team membership from the API | required-reviewer branch policies matched by path filter; group membership resolved |
| Rate limits | GraphQL cost and `x-ratelimit-*`; secondary limits with backoff | `Retry-After` and `X-RateLimit-*` |
| Identity | `/user` (login, node id, email if public or `user:email` scope), org teams | `connectionData` (authenticated user), identities and group memberships need the Graph or identities scope |
| Editions | github.com, Enterprise Cloud (data residency), Enterprise Server (`/api/v3`) | Services; Server (collections, api-version 5.0 to 7.0) |

**Editions and auth (owner's decision, 2026-12-16, [#145](https://github.com/wdonaldson/side-car/issues/145))**: GitHub.com, Enterprise Cloud and Enterprise Server; Azure DevOps Services and Server. ADO PATs by file path or keychain; GitHub SSH keys for git and a token for the API. HTTPS proxy, custom CA bundles, SSO-authorised tokens (a 403 asking for SSO says what to do). Every edition and auth path is proven against the mocks.

## Backlog *(mandatory)*

Sub-issues of the epic today (snapshot [github/issues.json](github/issues.json)); all are M1. [tasks.md](tasks.md) splits them further and proposes the slices that are missing; none of those exists as an issue yet.

| Issue | Slice | Milestone | ACs |
|---|---|---|---|
| #35 | Connector contract: neutral PR model and contract test suite | M1 | AC-F01-5.1 |
| #36 | GitHub connector (read): orgs, repos, PRs, threads, checks, CODEOWNERS | M1 | AC-F01-1.1, AC-F01-1.2, AC-F01-1.4, AC-F01-5.1 |
| #37 | Azure DevOps connector (read): projects, repos, PRs, threads, iterations, policies | M1 | AC-F01-1.1, AC-F01-1.2, AC-F01-5.1 |
| #38 | Sync scheduler: polling, incremental updates, rate-limit budgets, change events | M1 | AC-F01-1.3, AC-F01-2.1 to 2.4, AC-F01-3.1, AC-F01-3.2 |
| #154 | Directory: identity per source and one person across GitHub and Azure DevOps | M1 | AC-F01-6.1, AC-F01-6.2, AC-F01-6.3 (the issue cites them as 5.1 to 5.3: see [NEEDS CLARIFICATION] 3) |

Not covered by any sub-issue today: AC-F01-4.1 (exclusions), the add-a-source and discover flow of AC-F01-1.1, and the mock request log AC-F01-4.1 is checked against. Prerequisites outside this feature: #24 fixtures, #26 store, #29 credential references (F12), #145 editions and auth, #152 active hours, #144 mocks.

## Out of scope

- Webhooks: the local-first app cannot receive them. The `ChangeSource` port keeps the door open (ADR-0011).
- Fetching code beyond diffs: [F09](https://github.com/wdonaldson/side-car/issues/10) (clones and worktrees).
- Posting, voting, merging and re-running checks: M2, through `actions` and the connector write port.
- Credential references, the credential form and Test: F12 ([#13](https://github.com/wdonaldson/side-car/issues/13)).
- The queue list, ranking and the "Sources" sidebar group: F02. App teams spanning platforms: F02 US6 ([#155](https://github.com/wdonaldson/side-car/issues/155)).

## Assumptions

- A source's credential comes from the `credentials` section as a `TokenSource` (F12, #29); this plan does not build it and the connectors cannot be integrated before it, though they can be built and contract-tested against the mocks with a stub `TokenSource` (the kit does this).
- Everything discovered is included unless excluded (the epic: "all open PRs in included repos"). The involvement searches explain why a PR matters; they do not narrow what is fetched.
- The mock servers (`mocks/github`, `mocks/ado`) are the recorded fixtures for CI (ADR-0022). Real-API recordings are opt-in, scrubbed by `check:secrets`, and never part of `npm run ci`.
- Open PRs only: merged and closed PRs are fetched once to record the close or merge event of a PR already in the cache, then kept for the retention window.
- One local principal (phase 1); every user-owned row carries `owner_id`, platform cache rows do not.

## Open questions *(carried from the epic, and new)*

Marked `[NEEDS CLARIFICATION]`. Each needs the owner on the epic before the task it blocks starts.

1. **[NEEDS CLARIFICATION] Default poll interval.** The epic says 2 minutes. `docs/architecture/quality-attributes.md` and `server/test/sync-rate-budget.test.ts` assume 5 minutes and cap a full cycle at 100 requests and 25% of the hourly allowance. SC-F01-2 asks for under 10% in steady state. The plan reconciles them as: a cycle is incremental (a handful of search calls and one detail fetch per changed PR), and a full re-read is rare; at 2 minutes that is about 3% of GitHub's 5,000 an hour. If the owner prefers 5 minutes the budget holds with more room. Affects T007 and the `sync.intervalMinutes` default.
2. **[NEEDS CLARIFICATION] Azure DevOps Server in v0.1?** The epic's open question proposes Later, #37 puts it out of scope, and the 2026-12-16 decision on #145 names it as supported. The plan builds the Services connector with the API version and collection prefix as parameters (the mock already serves `server` flavour 5.0 to 7.0), proves Server against that mock if cheap, and does not promise it in v0.1 until the owner says.
3. **[NEEDS CLARIFICATION] AC ids on #154.** The issue lists AC-F01-5.1 to 5.3; the epic has the directory ACs as 6.1 to 6.3 (US6) and 5.1 is the contract. The owner should correct #154's body. This spec follows the epic.
4. **[NEEDS CLARIFICATION] Who records the user's own account?** AC-F12-6.1 (credentials) says the user's own platform account is recorded when a source is set up; AC-F01-6.1 (directory) says sync records it. The plan has one owner, `directory`, fed by sync's cached identity (see plan, "Identity flow"), and the credential Test only displays what the connector read. The owner should confirm F12's AC wording matches.
5. **[NEEDS CLARIFICATION] Where do the add, discover and exclude screens live?** F01's epic implies a Sources view; F12's Credentials tab shows the same sources. The plan puts the source list, add and exclude controls in `web/src/sections/sync` and composes them into the Credentials tab that F12 builds.
