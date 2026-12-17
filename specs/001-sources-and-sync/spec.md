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
- **III. GitHub holds the scope; the loop closes there**: the ACs below are the epic's, with its IDs and wording. Where the epic and its sub-issues disagree, this spec lists it under the open questions and the owner fixes the epic first. No sub-issue is created by this plan.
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

- **FR-001**: The system MUST model a source as a GitHub host (github.com, Enterprise Cloud including data-residency hosts, or a GitHub Enterprise Server URL) or an Azure DevOps organisation (v0.1: Services; later: Server), and discover the organisations or projects and repositories its credential can see.
- **FR-002**: Users MUST be able to exclude any organisation, project or repository, and an excluded scope MUST cause no request.
- **FR-003**: Sync MUST poll each source on its own schedule (a Global setting, default every 5 minutes), only inside active hours, incrementally by platform timestamps, and MUST honour the background gate (active hours) for unattended polls while a manual "Sync now" bypasses it.
- **FR-004**: Sync MUST store, for each open PR, the PR, its reviewers and votes, threads and comments, checks and policies, iterations or head SHAs, linked work items and changed paths, and record why it is in the user's world (reviewer, team reviewer, author, mentioned, code owner).
- **FR-005**: Sync MUST append one change event per real change, keyed by platform facts, exactly once however often a poll sees it (ADR-0011); the first sync MUST mark its events `backfill`.
- **FR-006**: Each source MUST have a rate budget read from the platform's headers (GitHub `x-ratelimit-*` and GraphQL cost; Azure DevOps `Retry-After` and `X-RateLimit-*`). A source that runs out MUST pause alone, report "partial sync", and resume without failing the others.
- **FR-007**: The app MUST open from its cache with no network and mark data stale with its age.
- **FR-008**: Both connectors MUST pass one contract suite, run on every registered connector (`server/test/registered-contracts.test.ts`), over the mock platforms standing in as the recorded fixtures (ADR-0022).
- **FR-009**: The directory MUST record the user's identity (login, platform id, email where available) and group and team memberships per source; link accounts across platforms by matching email or by user confirmation; allow linking and unlinking; and say which feature degrades when a credential cannot read group membership.
- **FR-010**: No sync or directory code path MAY write to a platform, and no secret MAY enter the cache, the logs or the API.
- **FR-011**: The Synced chip MUST show the time since the last good sync, the states syncing, partial (with the retry time) and stale (with the age), and offer "Sync now".

### Key Entities

See [data-model.md](data-model.md): `source`, `scope_node`, `pull_request` and its children, `pr_involvement`, `sync_cursor`, `rate_budget`, `sync_cycle`, `change_event` and `consumer_cursor`, `platform_account`, `person`, `team`, `membership`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-F01-1** A full sync of the fixture set (50 PRs, 5 orgs or projects) completes in under 30 seconds.
- **SC-F01-2** Incremental polls use under 10% of a source's hourly rate budget in steady state.

(Both are the epic's. SC-F01-2 is held at the default 5-minute interval, the same interval the existing `sync-rate-budget` budget uses.)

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

**Editions and auth (owner's decision, 2026-12-16, [#145](https://github.com/wdonaldson/side-car/issues/145); narrowed to cloud only, then widened again the same day)**: v0.1 is GitHub.com, Enterprise Cloud, GitHub Enterprise Server and Azure DevOps Services; only Azure DevOps Server is later, and the connectors stay edition-aware. ADO PATs by file path or keychain; GitHub SSH keys for git and a token for the API. HTTPS proxy, custom CA bundles, SSO-authorised tokens (a 403 asking for SSO says what to do). Every v0.1 edition and auth path is proven against the mocks.

**Azure DevOps comments and the poll (T053, [#577](https://github.com/wdonaldson/side-car/issues/577))**: Azure DevOps has no "updated since" filter on a pull request or its threads, and Microsoft's published pull-request fields (REST 7.1) change on a push, a vote, a label, a title, a description, a draft flag, a merge status or a close, but not on a comment. So a poll reads a PR's threads when the list shows it moved, and otherwise at most every 15 minutes (each PR's turn spread across that window, so reads do not arrive together). The worst case for AC-F01-2.3 on Azure DevOps is a comment on a PR that did not otherwise move appearing 15 minutes after it was posted, plus up to one poll interval: 20 minutes at the default five. On GitHub it appears at the next poll. Pushes, votes, label and title changes are seen at the next poll on both. Whatever the connector finds late is handed to sync with a time after sync's cursor and handed again at every poll until the cursor has reached it, so a cursor that moved on in the meantime, or a cycle that failed after the read, does not lose it. A restart of the app forgets what was read; a comment from the last 15 minutes is still found, and a label, vote or title changed in those minutes waits for the full refresh. Closing the gap further means Azure DevOps service hooks, which a local-first app cannot receive.

**A PR that cannot be stored or read (T055, [#592](https://github.com/wdonaldson/side-car/issues/592))**: when storing one fetched pull request fails, the others are stored and the cursor moves on, and the failed one is asked for again at each of the next three polls whatever the cursor says. After three tries it waits for the next full refresh, which asks for it by its key (a full refresh lists open PRs only, so a PR that closed in the meantime is still read and stored as closed), so one PR that always fails costs three extra fetches, not one at every poll. A new change on a PR that used its tries earns one more try, and the same change does not. A PR whose repository is excluded, or that leaves the source's scopes, is forgotten with no request about it. The cycle finishes partial with "N pull request(s) could not be stored" for as long as any is not stored, so the status and the chip say so; it is ok again once all are. The same holds for a PR whose read fails because the platform's answer is not understood ([#615](https://github.com/wdonaldson/side-car/issues/615)): it is not a PR that is up to date, so the cycle finishes partial ("N pull requests could not be updated") and asks again. A full refresh counts as done only when its cycle read everything ([#606](https://github.com/wdonaldson/side-car/issues/606)). A source with no record yet of such PRs (synced by an older version that skipped them silently) is read in full once at its next poll. A full refresh that stops before it read everything (the rate reserve, a limit) stays due and carries on where it stopped: it keeps the PRs it read and skips them at the next cycle unless they changed since, reading what changed first, so a source too big for one rate window finishes over several cycles and is never started again at its oldest PR.

**GitHub search scopes, checked live (2026-12-17, [#308](https://github.com/wdonaldson/side-car/issues/308))**: one read-only pass against github.com, outside CI, no token stored. Several `repo:` qualifiers, several `user:` qualifiers and `user:` mixed with `repo:` are ORed (also in groups of four, the connector's `SCOPES_PER_QUERY`); `@me` qualifiers are ANDed with the scope group; the `updated:>=<ISO time>Z` cursor is accepted. Not checked live: `team-review-requested:` (the account had no teams), GitHub Enterprise Server and SAML SSO organisations; those stay proven against the mock only.

## Backlog *(mandatory)*

Sub-issues of the epic today (snapshot [github/issues.json](github/issues.json)); all are M1. [tasks.md](tasks.md) splits them further and proposes the slices that are missing; none of those exists as an issue yet.

| Issue | Slice | Milestone | ACs |
|---|---|---|---|
| #35 | Connector contract: neutral PR model and contract test suite | M1 | AC-F01-5.1 |
| #36 | GitHub connector (read): orgs, repos, PRs, threads, checks, CODEOWNERS | M1 | AC-F01-1.1, AC-F01-1.2, AC-F01-1.4, AC-F01-5.1 |
| #37 | Azure DevOps connector (read): projects, repos, PRs, threads, iterations, policies | M1 | AC-F01-1.1, AC-F01-1.2, AC-F01-5.1 |
| #38 | Sync scheduler: polling, incremental updates, rate-limit budgets, change events | M1 | AC-F01-1.3, AC-F01-2.1 to 2.4, AC-F01-3.1, AC-F01-3.2 |
| #154 | Directory: identity per source and one person across GitHub and Azure DevOps | M1 | AC-F01-6.1, AC-F01-6.2, AC-F01-6.3 (the issue body still cites 5.1 to 5.3; being corrected on GitHub) |

Not covered by any sub-issue today: AC-F01-4.1 (exclusions), the add-a-source and discover flow of AC-F01-1.1, and the mock request log AC-F01-4.1 is checked against. Prerequisites outside this feature: #24 fixtures, #26 store, #29 credential references (F12), #145 editions and auth, #152 active hours, #144 mocks.

## Out of scope

- Webhooks: the local-first app cannot receive them. The `ChangeSource` port keeps the door open (ADR-0011).
- Fetching code beyond diffs: [F09](https://github.com/wdonaldson/side-car/issues/10) (clones and worktrees).
- Azure DevOps Server (the on-premises half of #145): after v0.1.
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

None open. Decided by the owner on 2026-12-16 and relayed by the coordinator; the epic carries each:

- **Editions in v0.1.** v0.1 covers github.com, GitHub Enterprise Cloud (including data-residency hosts), GitHub Enterprise Server (AC-F01-1.4 is v0.1 again: "yes, we need to support enterprise github") and Azure DevOps Services. Only Azure DevOps Server comes later. The connectors keep edition-aware seams (base URL, API path and version, collection prefix, an `edition` on each source) so adding it is configuration plus proof, not a rewrite.
- **Poll interval**: every 5 minutes, a Global setting, only inside active hours (AC-F00-9.5). This matches `docs/architecture/quality-attributes.md` and `server/test/sync-rate-budget.test.ts`.
- **AC ids on #154**: the directory ACs are AC-F01-6.1 to 6.3. The issue body still cites 5.1 to 5.3 and is being corrected on GitHub; this spec uses 6.x throughout.
- **Who records "me"**: credentials (F12) records the authenticated identity per source (AC-F12-6.1); the F01 directory consumes it. AC-F01-6.1 reads it and does not own it.
- **Where add, discover and exclude live**: Settings → Sources (F11's scope tree), with a first-run entry from the empty Focus state.
