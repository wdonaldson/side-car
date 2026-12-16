**Feature F01** · Sources and sync · **Milestones:** M1 (read), M2 (write actions use the same connectors) · **Priority:** P0

> **This epic is the source of truth for the feature's scope.** Its sub-issues are the outstanding work. Build it with spec-kit: `/speckit-github-pull 2` ([how](https://github.com/wdonaldson/side-car/blob/main/docs/development-model.md#from-epic-to-code-spec-kit)). Change scope here first; acceptance-criterion IDs never change meaning.

## Problem

Reviewers work across several GitHub orgs and Azure DevOps orgs and projects. Neither platform shows all of them in one place; the ADO org-wide PR view exists only through the API.

## User stories

- **US1 (P1)** As a reviewer, I connect each GitHub host or org and each ADO org once, and every PR I can see shows up in one place.
- **US2 (P1)** As a reviewer, I see when the data was last synced and can sync now.
- **US3 (P2)** As a reviewer on a slow or rate-limited connection, the app keeps working from its cache and tells me what is stale.
- **US4 (P2)** As a reviewer, I exclude orgs, projects or repos I don't want, and they are never fetched.

- **US6 (P1)** As a reviewer, the app knows who I am on every source and recognises me as the same person on GitHub and Azure DevOps, so "me", "my teams" and mentions work across platforms.

## Visuals

From the [walkthrough](https://github.com/wdonaldson/side-car/blob/main/docs/learn/README.md) (sample data). Each caption ends with the deep link to open in `docs/learn/review-queue.html`. Re-take with `scripts/shoot-visuals.sh docs/visuals/F01-sources-and-sync`. The acceptance criteria win where a picture differs.

<table>
<tr><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F01-sources-and-sync/queue-all-sources.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F01-sources-and-sync/queue-all-sources.png" width="420"></a><br><sub>Full queue, "All open": PRs from GitHub and Azure DevOps in one list; the Sources group in the sidebar and the Synced chip in the top bar<br><code>#view=all</code></sub></td><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F01-sources-and-sync/settings-sources.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F01-sources-and-sync/settings-sources.png" width="420"></a><br><sub>Settings → Credentials at Global: every connected source with its API and git access, status and Test<br><code>#tab=settings&scope=global&stab=creds</code></sub></td></tr>
</table>

## Behaviour

- A **source** is a GitHub host (github.com or a GitHub Enterprise Server URL) or an ADO organisation (Services or Server). Under a source, the app discovers orgs or projects and repos the credential can see. The user can exclude any of them.
- Sync polls each source every N minutes (Global setting, default 5; owner decision 2026-12-16), only inside active hours (AC-F00-9.5). It is incremental: GitHub uses `updated:>=` searches plus per-PR GraphQL; ADO uses PR lists filtered by status and `minTime`, then per-PR threads and iterations.
- Sync pulls, for open PRs the user is involved in (reviewer, team reviewer, author, mentioned, code owner) and for all open PRs in included repos:
  - the PR itself and its reviewers and votes;
  - threads and comments;
  - checks and policies;
  - iterations or head SHAs;
  - linked work items;
  - changed paths, to work out code ownership.
- Rate limits: each source has a budget. GitHub uses the GraphQL cost and `x-ratelimit-*` headers; ADO uses `Retry-After` and the `X-RateLimit-*` headers. Sync backs off and reports "partial sync" rather than failing.
- Change events are recorded for anything new: a PR opened, a push, a comment, a mention, a review requested, a vote, a check changing state, a merge or close. Ranking, Focus, auto-review and metrics consume these events.
- Both connectors implement one contract (`server/connectors/contract`) and pass the same contract tests on recorded fixtures.

## Acceptance criteria

### US1 Connect and list
- [ ] **AC-F01-1.1** **Given** valid credentials for a GitHub source and an ADO source, **when** the user adds them, **then** their orgs or projects and repos are listed within 30 seconds on fixture data.
- [ ] **AC-F01-1.2** **Given** both sources are connected, **when** sync completes, **then** open PRs from both platforms appear in one list with their platform badge.
- [ ] **AC-F01-1.3** **Given** the same PR is fetched by several searches (requested, mentioned, code owner), **when** sync runs repeatedly, **then** it appears exactly once.
- [ ] **AC-F01-1.4** **Given** a GitHub Enterprise Server URL, **when** it is added as a source, **then** it syncs the same way as github.com.

### US2 Freshness
- [ ] **AC-F01-2.1** **Given** a completed sync, **when** the user looks at the top bar, **then** the Synced chip shows the time since the last successful sync.
- [ ] **AC-F01-2.2** **Given** the user clicks Synced ("Sync now"), **when** a poll is not already running, **then** a poll runs immediately and the chip updates when it finishes.
- [ ] **AC-F01-2.3** **Given** a new comment on a fixture PR, **when** the next poll runs, **then** the comment appears and exactly one change event is recorded.
- [ ] **AC-F01-2.4** **Given** each event kind (opened, push, comment, mention, review requested, vote, check state, merge, close), **when** it happens on a fixture PR, **then** exactly one change event of that kind is recorded.

### US3 Rate limits and offline
- [ ] **AC-F01-3.1** **Given** a source hits its rate limit, **when** sync runs, **then** that source pauses, the chip shows "partial sync, retrying at hh:mm", and other sources keep syncing.
- [ ] **AC-F01-3.2** **Given** the network is down, **when** the app starts, **then** it opens from the cache and marks the data as stale with its age.

### US4 Exclusions
- [ ] **AC-F01-4.1** **Given** a repo is excluded, **when** sync runs, **then** no request is made for it (checked against recorded requests) and its PRs disappear from every view.

### Contract
- [ ] **AC-F01-5.1** **Given** recorded fixtures for both platforms, **when** the connector contract suite runs, **then** both connectors pass it.

### US6 Identity (directory)
- [ ] **AC-F01-6.1** **Given** a connected source, **when** it syncs, **then** the app records the user's identity there (login, id, email where available) and the groups and teams they belong to.
- [ ] **AC-F01-6.2** **Given** identities on GitHub and Azure DevOps with a matching email or a user-confirmed link, **when** shown, **then** they are one person everywhere (requests, mentions, ownership, load); unmatched identities can be linked or unlinked in Settings.
- [ ] **AC-F01-6.3** **Given** a PAT that can't read group membership, **when** syncing, **then** the app says which feature degrades and how, instead of guessing.

## Edge cases

- A PR moves between repos (transfer) or a repo is renamed: it keeps its history and is not duplicated.
- A credential loses access to one org: that org shows "no access", the rest keep syncing.
- Clock skew between the machine and the platform must not drop events (use platform timestamps).

## Platform notes

| | GitHub | Azure DevOps |
|---|---|---|
| Find my PRs | search `review-requested:@me`, `team-review-requested`, `author:@me`, `mentions:@me`, `involves:@me` | `searchCriteria.reviewerId`, `creatorId`; mentions are found by parsing threads |
| Threads | review threads (GraphQL) plus issue comments | PR threads with `threadContext` |
| Checks | check runs and statuses, required checks from branch protection or rulesets | policy evaluations (build, reviewers, work items, comments) |

**Editions and auth (owner's decision, 2026-12-16, [#145](https://github.com/wdonaldson/side-car/issues/145)):**
- v0.1: GitHub.com, GitHub Enterprise Cloud (including data-residency hosts), GitHub Enterprise Server and Azure DevOps Services. Later: Azure DevOps Server (on-premises collections).
- Azure DevOps: PATs, referenced by file path or keychain entry. GitHub: SSH keys for git operations; the API needs a token (an existing `gh` login, a fine-grained PAT, or a GitHub App later), because GitHub's API doesn't accept SSH keys.
- Corporate networks: HTTPS proxy, custom CA bundles, SSO-authorised tokens (a 403 asking for SSO says what to do), IP allow-lists documented.
- Every edition and auth path is proven against the mock servers ([ADR-0022](https://github.com/wdonaldson/side-car/blob/main/docs/adr/0022-mock-platforms-engine-and-storybook.md)).

## Success measures

- **SC-F01-1** A full sync of the fixture set (50 PRs, 5 orgs or projects) completes in under 30 seconds.
- **SC-F01-2** Incremental polls use under 10% of a source's hourly rate budget in steady state.

## Out of scope

Webhooks; the local-first app can't receive them. Fetching code beyond diffs is [F09](https://github.com/wdonaldson/side-car/issues/10)'s job.

## Open questions

- ~~Should Azure DevOps Server (on-premises) be in v0.1 or Later?~~ **Decided 2026-12-16 by the owner: "Cloud only in v0.1", then "yes, we need to support enterprise github".** v0.1 supports github.com, GitHub Enterprise Cloud, GitHub Enterprise Server and Azure DevOps Services. Azure DevOps Server follows in a later release.

## Slices

The sub-issues of this epic deliver it; each names the acceptance criteria it covers. The owner closes the epic when every sub-issue is closed and converge reports Converged.

## Execution (spec-kit)

<!-- speckit:execution:start -->
Not pulled yet.
<!-- speckit:execution:end -->





