# F01 Sources and sync

**Epic:** [#2](https://github.com/wdonaldson/pr-review-dash/issues/2)

- Milestone: M1 (read), M2 (write actions use the same connectors)
- Status: Specified
- Prototype: top bar "Synced" chip; Settings → Credentials

## Problem

Reviewers work across several GitHub orgs and Azure DevOps orgs and projects. Neither platform shows all of them in one place; the ADO org-wide PR view exists only through the API.

## User stories

- As a reviewer, I connect each GitHub host or org and each ADO org once, and every PR I can see shows up in one place.
- As a reviewer, I see when the data was last synced and can sync now.
- As a reviewer on a slow or rate-limited connection, the app keeps working from its cache and tells me what is stale.

## Behaviour

- A **source** is a GitHub host (github.com or a GitHub Enterprise Server URL) or an ADO organisation (Services or Server). Under a source, the app discovers orgs or projects and repos the credential can see. The user can exclude any of them.
- Sync polls each source every N minutes (Global setting, default 2). It is incremental: GitHub uses `updated:>=` searches plus per-PR GraphQL; ADO uses PR lists filtered by status and `minTime`, then per-PR threads and iterations.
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

- [ ] Adding a GitHub source and an ADO source with valid credentials lists their orgs, projects and repos within 30 seconds on fixture data.
- [ ] Open PRs from both platforms appear in one list, with no duplicates after repeated syncs.
- [ ] A new comment on a fixture PR appears after the next poll and creates exactly one change event.
- [ ] Hitting a rate limit pauses that source, shows "partial sync, retrying at hh:mm", and the rest keep syncing.
- [ ] "Sync now" runs a poll immediately and updates the chip time.
- [ ] Excluded repos are not fetched.
- [ ] Contract tests pass for both connectors.

## Platform notes

| | GitHub | Azure DevOps |
|---|---|---|
| Find my PRs | search `review-requested:@me`, `team-review-requested`, `author:@me`, `mentions:@me`, `involves:@me` | `searchCriteria.reviewerId`, `creatorId`; mentions are found by parsing threads |
| Threads | review threads (GraphQL) plus issue comments | PR threads with `threadContext` |
| Checks | check runs and statuses, required checks from branch protection or rulesets | policy evaluations (build, reviewers, work items, comments) |

## Out of scope

Webhooks; the local-first app can't receive them. Fetching code beyond diffs is [F09](F09-agentic-review.md)'s job.

## Open questions

- Should Azure DevOps Server (on-premises) be in v0.1 or Later? Proposed: Later.
