# Data Model: F02 Full queue and ranking

**Spec**: [spec.md](spec.md) · **Plan**: [plan.md](plan.md)

Owner section per table (ADR-0007, ADR-0010). Every user-owned row carries `owner_id`; platform cache rows (F01) do not. IDs are ULIDs from the F00 id helper. Timestamps are UTC milliseconds. Nothing here stores a secret. Tables are added by numbered migrations, each in the PR of the task that needs it, never ahead of it.

## What F02 reads, and what it writes

F02 reads the PR cache and its change events (F01, `sync`), the derived facts (F04, `facts`: provenance, risk tier, ownership, readiness), whose turn it is (F07, `conversations`), p75 pickup times (F14, `metrics`), and people and teams (`directory`). It writes only the tables below. The Full queue itself has **no table**: a row is a projection of those inputs through the scorer, in the `QueueItem` shape ([API](#the-queue-api-shape)).

## `ranking` (tier 6)

### Score: computed, not stored (proposal D2)

`score(inputs, weights) -> { score, factors[] }` is a pure function. `factors[]` is the list of `{ signal, label, points }` that were not zero; `score` is **defined** as their sum, so AC-F02-2.1 holds by construction and a test (property test over fixture PRs and random weights) holds it forever. The queue computes it on read for the PRs of the view (500 PRs times 9 signals is arithmetic). If the performance test for AC-F02-5.1 says otherwise, the fallback is a derived table, rebuilt by a change-event consumer and on a weight change:

| Table (fallback only) | Key | Columns | Note |
|---|---|---|---|
| `pr_score` | `(owner_id, pr_key)` | `score`, `computed_at`, `weights_version`, `head_sha` | rebuilt, never edited |
| `score_factor` | `(owner_id, pr_key, signal)` | `points`, `detail` (JSON text for the breakdown) | |

### Search index (proposal D4)

| Table | Key | Columns | Note |
|---|---|---|---|
| `search_doc` | FTS5 virtual table, one row per open PR, keyed by an unindexed `pr_key` (a rowid is not stable across a VACUUM) | `title`, `repo`, `number`, `author`, `work_item`, `comments` (the concatenated text of cached comments) | derived from the cache by a change-event consumer; rebuildable from the cache at any time (`rebuild-search-index` job); searched across all open PRs, not one view (decision 7) |

FTS5 lives in SQLite, so the dependency rule is kept by owning the migration in `storage` and the query port in `ranking`. A PR's text is hostile input: it is indexed as text, never executed, never logged.

### Settings keys (registered by `ranking` through the registry)

Read only through the resolver (hard rule). The registry names a key `<section>.<name>` with one dot, so a weight is `ranking.weightAge` and not `ranking.weight.age`. All Global in v0.1 (decision 6; a per-scope cascade comes later); none is a column.

| Key | Default | Note |
|---|---|---|
| `ranking.weightAge` | from the prototype's numbers (owner decision 1: the prototype's numbers on an unbounded points scale) | age relative to the team's p75 |
| `ranking.weightBlocking` | | blocks other PRs |
| `ranking.weightRequiredReviewer` | | required reviewer or code owner |
| `ranking.weightRepliesWaiting` | | replies waiting on me |
| `ranking.weightChecks` | | checks state |
| `ranking.weightSizePenalty` | | penalty above the size budget |
| `ranking.weightUnownedAgent` | | agent-authored with no owner |
| `ranking.weightAi` | | AI risk or raised (raise only) |
| `ranking.weightNewCommits` | | new commits since my review |
| `ranking.defaultP75Hours` | 24 (working hours as the active-hours setting defines them, AC-F00-9.5; decision 5) | used when a team, or no team, has a p75; the breakdown says so (AC-F02-2.4) |
| `history.retentionDays` (registered by `activity`) | 180 (Global; decision 11) | how long History keeps closed PRs (AC-F02-7.3); pruned by a recurring job, which writes one Activity entry per run |

### Views (data, not a table)

A view is `{ id, label, group, hint, predicate }` in `ranking/domain/views.ts`; its count is `rows.filter(predicate).length` over the same rows the list shows, so AC-F02-3.1 cannot drift. Views are fixed in v0.1: no saved views.

## `directory` (tier 4): teams (US6)

F01 owns identity and `platform_account`, `person`, `membership`. US6 adds the app-team layer on top of them.

| Table | Key | Columns | Note |
|---|---|---|---|
| `team` | `id` | `owner_id`, `name`, `origin` (`seeded` or `manual`), `p75_hours` (nullable, from `metrics` when known; the p75 belongs to the app team, decision 9), `created_at` | edited in Settings, Teams, by whoever uses the single-user local app (no lead role) |
| `team_member` | `(team_id, person_id)` | `origin` (`seeded` or `manual`), `source_account_id` (the platform account it was seeded from, null if manual), `removed` (a manual removal of a seeded member, kept so a sync does not re-add it) | |
| `team_repo` | `(team_id, repo_id)` | `origin`, `evidence` (`codeowners`, `branch-policy` or `manual`), `removed` | |
| `team_conflict` | `id` | `team_id`, `kind`, `detail`, `seen_at`, `resolved_at` | a platform change that disagrees with a manual one (AC-F02-6.3) |

A sync updates the `seeded` rows and never touches a `manual` row or a row the lead removed; where the platform now disagrees with a manual choice, it adds a `team_conflict` for the lead to resolve. Every change by the user is an Activity entry (AC-F02-6.2).

## `activity` (tier 1): History (US7)

Built and merged for the read side (#210); the write side is not.

| Table | Key | Columns | Status |
|---|---|---|---|
| `closed_pr` | `(owner_id, pr_key)` | the `ClosedPrRow` of `packages/contracts/src/history-store.ts` (platform, repo, number, title, author, final state, closed at, url, fetched at, snapshot JSON: the user's comments, votes, AI state and findings) | contract 1.0.0 merged; in-memory adapter merged; **SQLite adapter and migration not built** |
| `pr_interaction` | `(owner_id, pr_key, id)` | `kind` (viewed-file, commented, replied, approved, voted, requested-changes, merged, closed, abandoned, ai-review, snoozed, pinned, assigned), `at`, `summary` | built (migration 8, the recording port `createInteractionRecorder`): the local kinds are recorded here, the posts and AI runs are read from the Activity log; decides whether a closed PR appears (AC-F02-7.1) |

History's date filter (`from`, `to`, or a preset that resolves to them) is a query on `closed_at` (decision 15). In the screen's address it is `days=7|30|90`, or `days=range` with `from` and `to` as `YYYY-MM-DD`: whole local days, both ends included, and a `from` after the `to` is refused with a message and no request. Rules: a PR appears in History only if it has at least one `pr_interaction` row; when sync sees it close, `closed_pr` is written once with the final state fetched once (AC-F02-7.3: no polling); when sync sees it reopen, `closed_pr` is removed and the PR returns to the queue (the interactions stay); `history.retentionDays` (Global, default 180) is the prune horizon, run by a recurring job that writes one Activity entry per run.

## The queue API shape

Typed in `packages/shared/src/api.ts`, validated at the edge. A draft exists on the parked branch (`QueueItem`, `QueueQuery`, `QueueResponse`, route `GET /api/v1/queue`); the plan keeps its shape, which the owner can still change before it merges:

- `QueueItem`: `prKey`, `source`, `org`, `repo`, `number`, `title`, `url`, `author` (human, or agent with the directing human or none), `waitHours`, `p75Hours`, `p75From` (`team` or `default`), `size` (added, deleted, files, budget), `risk` and `riskFrom` (the one line), with `riskRule` (the rule's name) and `riskPath` (the changed path that matched) when they are known (F04 T016), `ai` (findings with counts and `raised`, none, not-run, skipped with a reason: never "clean"), `checks`, `approvals`, `openThreads`, `conflict`, `newCommits`, `repliesWaiting`, optional `stack`, `workItem`, `summary`, and `score` with `factors[]`.
- `QueueQuery`: `view`, `q` (searches all open PRs, whatever the view: decision 7), `source`, `risk`, `author`, `limit`, `offset`.
- `QueueResponse`: `view`, `items`, `total`, `views` (each with its count, whatever the filters), `all`.

`GET /api/v1/history` and `GET /api/v1/history/entry` are merged (#210).

## Retention and privacy

History rows hold the user's own comments and the AI's findings about code: they are local, owner-scoped, pruned by the retention setting, and never logged. The search index holds PR text and is rebuilt from the cache. Deleting a source (F01) removes its rows here with it.
