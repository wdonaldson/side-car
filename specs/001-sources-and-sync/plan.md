# Implementation Plan: F01 Sources and sync

**Branch**: `f01-sources-sync` | **Date**: 2026-12-16 | **Spec**: [spec.md](spec.md) | **Epic**: [#2](https://github.com/wdonaldson/side-car/issues/2)

**Input**: [spec.md](spec.md), the F00 foundation as built on `main` (sections, contracts, job queue, settings, Activity log, mock platforms, background gate), ADRs [0006](../../docs/adr/0006-settings-scope-cascade.md), [0008](../../docs/adr/0008-process-model-and-job-queue.md), [0009](../../docs/adr/0009-background-operations-lifecycle.md), [0010](../../docs/adr/0010-storage-ports-ids-and-migrations.md), [0011](../../docs/adr/0011-change-event-pipeline.md), [0013](../../docs/adr/0013-extension-registry-and-versioning.md), [0022](../../docs/adr/0022-mock-platforms-engine-and-storybook.md).

**Status**: proposed for the owner's review. Nothing here is a sub-issue yet.

## Summary

F01 fills three empty sections, from the bottom up:

1. **`connectors`** (tier 2): the GitHub and Azure DevOps read clients behind the existing `SourceConnector` contract, and the platform-neutral model they map to. Pure translation: no storage, no scheduling, no business rules.
2. **`sync`** (tier 3): sources and the org/project/repo tree, the PR cache, the poll jobs, rate budgets, change-event derivation, exclusions, and the Synced chip. It owns the cache and is the only writer of the event log's inputs.
3. **`directory`** (tier 4): who the user is on each source and across platforms (US6).

Everything F01 needs from F00 exists: the contract and its kit (`packages/contracts/src/source-connector*.ts`), the `ChangeEvent`/`EventLog`/`ChangeSource` types, the job queue with recurring rows (`service/recurring.ts`), the background gate (`BackgroundGate`, `service/background-gate.ts`), the Activity `sync` entry kind, both mock servers with scenarios and faults, and the `registered-contracts` test that runs the kit on every registered connector. What does not exist: any table beyond jobs, settings, Activity and the ledger; the `credentials` section (#29, F12); a request log in the mocks; and the web `sync` and `directory` sections. The plan builds those, in that order.

## Technical Context

**Language/Version**: TypeScript 5.x strict on Node.js 22; the existing npm workspace.

**Primary Dependencies**: no new runtime dependency for Azure DevOps (plain `fetch`). GitHub uses `@octokit/graphql` and `@octokit/rest` as chosen in the F00 plan (MIT; `check:licences` gates them). Proxy and custom CA support (#145) needs an HTTP dispatcher on top of `fetch`: `undici`'s `EnvHttpProxyAgent` (MIT) is the one dispatcher, decided in T032: a direct dependency of the server at the version already in the tree. Each new dependency is its own justified line in its PR.

**Storage**: SQLite through the storage ports; new tables in numbered migrations, owner section per table ([data-model.md](data-model.md)). Better-sqlite3 stays inside `storage` ([ADR-0007](../../docs/adr/0007-sections-and-dependency-rule.md)): `sync` and `directory` write through repository ports registered in a `UnitOfWork`, like `activity` and `settings` do today.

**Testing**: Vitest per section, test-first for the pure logic (mapping, event derivation, cursors, budgets, linking); the contract kit for connectors; integration suites over the two mock servers in `server/test/` (cross-section); Playwright for the chip, the Sources panel and the identity panel at 390, 768 and 1440. No live platform in CI.

**Target Platform**: as F00.

**Performance Goals**: SC-F01-1 (50 PRs across 5 orgs/projects, full sync < 30 s) and SC-F01-2 (steady-state incremental < 10% of the hourly budget), both as tests ([Proof for every AC](#proof-for-every-ac)). The existing budgets in `docs/architecture/budgets.json` (`sync-rate`: 100 requests per full cycle over 500 PRs in 50 repos; `change-event`: < 1 s to UI invalidation; `offline-cache`) become live checks.

**Constraints**: read-only against platforms; no secret in the cache or logs; text from PRs is hostile and never logged; loopback API only; offline start from cache.

**Scale/Scope**: about 500 open PRs across 10 to 50 repos on two platforms per user.

## Constitution Check

*Gate before Phase 0; re-checked after Phase 1. Result: **pass**, with the open questions in the spec.*

| Principle | Status | How |
|---|---|---|
| I, II | N/A | no approvals, no AI input or output |
| III | Pass | AC ids and wording are the epic's; drift is listed in the spec, not fixed in a file |
| IV | Pass | connectors are built read-only here; a test asserts the mock write log is empty after a cycle |
| V | Pass | `TokenSource` only; recordings scrubbed; PR text never logged; responses validated with TypeBox before mapping |
| VI | Pass | one contract, one kit, the same integration tests over both mocks; platform differences are named in the spec |
| VII | Pass | connector extension at 1.x; `ChangeSource` port; new platform = new connector |
| VIII | Pass | rate limits and offline are states, not errors; the gate holds unattended polls to active hours |
| IX | Pass | every AC has a proof below; chip states and Sources panel get screenshots |
| X, XI | Pass | three sections with namespaces `prdash:connectors`, `prdash:sync`, `prdash:directory`; Activity `sync` entry per cycle |
| XII | Pass | shared layout primitives; three viewports; touch targets at least 44 px |

## Project Structure

### Documentation (this feature)

```text
specs/001-sources-and-sync/
  github/        snapshot of epic #2 and its sub-issues (pulled, never edited by hand)
  spec.md        the epic's ACs, constitution check, platform notes, backlog, open questions
  plan.md        this file
  data-model.md  tables, keys, event keys, ownership
  tasks.md       tasks mapped to the existing sub-issues, with the proposed new slices
```

### Source code

```text
packages/contracts/src/source-connector.ts     typed neutral model, optional new members (1.1.0)   [T001]
server/src/sections/connectors/                tier 2
  domain/   model.ts (neutral types as TypeBox schemas), errors.ts (RateLimited, NoAccess, Sso), ownership.ts (CODEOWNERS, path policy)
  adapters/ github/ (graphql, rest, editions), ado/ (rest, api-versions, flavours), http.ts (proxy, CA, retry-after)
  test/     contract/ (the kit per connector), mapping/ (unit, test-first), recordings/ (scrubbed)
server/src/sections/sync/                      tier 3
  domain/   derive-events.ts, cursor.ts, budget.ts, involvement.ts, status.ts, settings.ts
  app/      cycle.ts (one source, one cycle), sources.ts (add, discover, exclude), scope-tree.ts
  adapters/ sqlite repositories (registered in the UnitOfWork), poll-handler.ts
  api/      routes: sources, sync status, sync now
  test/     unit (domain), integration against the mocks
server/src/sections/directory/                 tier 4
  domain/   linking.ts, degrade.ts      app/ identity.ts      api/ people routes      test/
server/src/sections/storage/migrations/        event log (T005), sync schema (T006), directory schema (T026)
server/test/                                   cross-section integration: sync over both mocks, SC-F01-1/2, sync-rate-budget (updated)
web/src/sections/sync/                         SyncChip, Settings → Sources (F11's scope tree), first-run entry from the empty Focus state, stories, tests
web/src/sections/directory/                    IdentityPanel, stories, tests
e2e/sync/  e2e/directory/                      Playwright, tagged with AC ids, three viewports
mocks/github  mocks/ado  mocks/shared         request log (T004)
```

`sections.json` already declares the three sections, their tiers and their dependencies (connectors: credentials; sync: connectors, credentials, settings, storage; directory: sync, settings, storage). No change to it is planned; if the dependency rules force one, it is its own PR with `check:sections`.

## Design decisions

Each is a proposal the owner can change; none contradicts an accepted ADR.

### D1. Connectors stay dumb; sync derives the events

The contract's `ChangeSource.poll` yields events, but a connector that tracked previous state to diff would carry state and duplicate the logic twice. Instead:

- `changeSource(src, scopes).poll()` yields only **hints**: `pr.updated` events whose key names the PR and its platform `updatedAt` (`upd:<prKey>:<updatedAt>`), found by `updated:>=cursor` searches (GitHub) or status-filtered lists with `minTime` (ADO), over the **included** scopes only.
- `sync` fetches `getPrDetail` for each hinted PR and **derives the fine events** (`pr.pushed`, `comment.added`, `vote.changed`, …) by diffing the new detail against the stored snapshot, in one pure function (`derive-events.ts`) with keys from platform facts ([data-model.md](data-model.md#event-keys)). One implementation serves both platforms; it is the part that most needs test-first and replay property tests.
- Webhooks later implement `ChangeSource` the same way and share the keys (ADR-0011).

*Rejected*: connectors emit finished events (two derivations to keep consistent, state inside an adapter); sync polls platform clients directly (breaks the connector contract and the write seam).

### D2. A cycle is one source, one job

- One recurring `sync.poll` row **per source** (`ensureRecurring` with `id = sourceId`, jittered first run). Each source has its own budget, cursor and failure, so one source's rate limit never stops another (AC-F01-3.1).
- The handler declares `gate(job) = { level: 'source', key: sourceId }`, so unattended polls obey active hours (owner decision on #152) and the first allowed poll after a closed window runs once (`GateDecision.catchUp`). `pausable: true`.
- **Sync now** enqueues the same kind with `manual: true` and a dedupe key per source: it bypasses the gate, and joins an already running poll instead of starting a second (AC-F01-2.2). A missing credential raises `JobWaitError` so the job waits for the credential, as `review.run` does.
- The handler re-arms itself from the current time (`recurringHandler`), so a night asleep is one poll, not a stampede.

### D3. The cycle, step by step

1. Resolve scopes: `discover` (on add, on demand and every N cycles) updates `scope_node`; `sync.excluded` is resolved through the settings cascade for each node, and excluded nodes are dropped **before** any request.
2. Read `sync_cursor` and `rate_budget` for the source. If the budget is closed (`resumeAt` in the future), record a partial state and stop.
3. `changeSource.poll(signal)` for the included scopes, from `cursor - overlap` (platform time; the overlap absorbs skew and is safe because events dedupe).
4. For hinted PRs, fetch details with bounded concurrency, checking the budget after each call. Out of budget (below the reserve, or a rate-limit error with `Retry-After` or reset time): stop, keep what is fetched, set `partial` with `resumeAt`.
5. For each fetched PR, **one transaction**: upsert the PR and its children, update involvement, derive events, append them to the log (`ON CONFLICT DO NOTHING` on `(source_id, event_key)`), and move the PR's own watermark. The source cursor advances only to the oldest unfetched hint, so a partial cycle resumes where it stopped.
6. Close the cycle: write `sync_cycle` (state, started, finished, counts, partial reason, resume time), append internal events `sync.cycle.completed` or `sync.cycle.partial`, and one Activity `sync` entry (`durationMs`, `prsChanged`, `events`, `apiCalls`, `rateRemaining`, `partial?`).
7. The first cycle for a source sets `backfill = true` on its events and emits `pr.discovered` instead of `pr.opened`, so connecting never triggers auto-review.

### D4. Exclusions are settings, not a column

`sync.excluded` is a Boolean setting at source, org and repo scope (`minScope: 'repo'`, `combine: 'nearest'`). The resolver already gives inheritance (exclude an org, re-include one repo) and the Settings scope picker gives the UI for free; nothing reads a raw value ([hard rule](../../AGENTS.md)). `sync` implements the settings `ScopeTree` port over `scope_node`, replacing `createKeyScopeTree` in `server/src/worker-handlers.ts`. Excluded PRs are hidden by a read-side filter, not deleted, so re-including is instant and nothing is refetched until the next cycle.

### D5. The cache is a snapshot; the log is the trigger

Per ADR-0011: current state lives in the cache tables; the log feeds consumers (ranking, Focus, auto-review, metrics) in `seq` order with their own cursors. F01 builds the log and the producer. It builds **no consumer**, except the test consumer in the integration suite.

### D6. Identity flow

`credentials` (tier 1) and `sync` (tier 3) cannot import `directory` (tier 4), so identity flows upward by reading, not calling:

- Each cycle, sync stores what the connector says in sync-owned `source_identity` (the credential's identity: login, platform id, email, kind, `groups_readable`) and `source_group` (teams and groups the account belongs to; the full team list is `listTeams`).
- `directory` reads them through `sync`'s `index.ts` and maintains `platform_account`, `person`, `team`, `membership` and `is_me_for`. It links two accounts when a **verified** email matches, or when the user confirms in Settings; it never links by display name. Unlink is a first-class action.
- Where a credential cannot read groups (`groups_readable = false`), `directory/degrade.ts` returns the list of features that degrade and how (team review requests are not recognised as mine; CODEOWNERS team rules do not match; load by team is blank) and the Sources panel shows it (AC-F01-6.3).
- A service-account credential is recorded as its own account (`kind = 'service'`) and never as "me". Who "me" is comes from the user-confirmed personal account (F12 US6), which F12 records as the authenticated identity per source (AC-F12-6.1). `directory` reads it and does not own it (owner decision, 2026-12-16).

### D7. Contract changes are additive

`PrDetailDto` carries `unknown[]` today. The typed neutral model (`PullRequest`, `Thread`, `Comment`, `Check`, `Reviewer`, `Vote`, `Iteration`, `WorkItemLink`, `ChangedPath`, `PolicyRequirement`, `TeamDto`) is introduced as **new exported types and TypeBox schemas** with contract version 1.1.0, new `ConnectorReads` members optional, and `IdentityDto` gaining optional `email`, `displayName`, `groupsReadable`. `npm run contracts:update` records the baseline. Making a member required, or narrowing `unknown[]` on the DTOs, is a major change (2.0.0) and, if the owner prefers it, belongs in the same PR as the kit and every registered connector. T001 decides which, with `check:contracts` as the referee.

### D8. The mocks are the recorded fixtures; add a request log

AC-F01-4.1 asks for "recorded requests" and SC-F01-2 asks for request counts, but neither mock records requests (only writes). T004 adds a read-side request log (`GET /__mock/requests`, `DELETE` to clear: method, path, status, latency, auth kind, never the token) to `mocks/shared`, used by both servers. Contract tests and the exclusion proof read it. Real-platform recordings stay opt-in and out of CI.

### D9. Editions: cloud in v0.1, seams for the rest

v0.1 supports github.com, GitHub Enterprise Cloud (data-residency hosts included), GitHub Enterprise Server (AC-F01-1.4) and Azure DevOps Services (owner decisions, 2026-12-16). Only Azure DevOps Server (#145's on-premises half) comes later. The connectors are built edition-aware from the start, so that later step is configuration and proof: the REST and GraphQL base URLs, the API path prefix (`/api/v3`), the ADO `api-version` and collection prefix are parameters of an `edition` profile on `source` (`github.com`, `ghec`, `ghes`, `ado-services`, `ado-server`), never `if` branches in the mapping code. The `github.com`, `ghec`, `ghes` and `ado-services` profiles are registered, tested and offered in the add-source flow in v0.1. The `ghes` profile is tested against the mock GitHub at its GHES-style base path (`/api/v3` for REST, `/api/graphql` for GraphQL, both already served); the `ado-server` profile exists as data and is exercised by no v0.1 test (the ADO mock already serves its `server` flavour).

### D10. Settings keys (registered by `sync`, through the registry)

| Key | Default | Scope | Combine | Note |
|---|---|---|---|---|
| `sync.intervalMinutes` | 5 (owner decision, 2026-12-16) | global | nearest | integer 1 to 60; unattended polls run only inside active hours |
| `sync.excluded` | false | source, org, repo | nearest | D4 |
| `sync.rateReservePercent` | 10 | global | nearest | headroom kept for the user's own tools |
| `sync.eventRetentionDays` | 90 | global | nearest | ADR-0011 |
| `sync.fullRefreshEvery` | 30 cycles | global | nearest | safety net that re-reads open PRs, catching what `updated` cursors miss |

## Phases and order

```text
prereqs (outside F01): #26 store, #29 credentials, #24 fixtures, #144 mocks (built), #152 gate (built)
Phase 2  Foundational      T001-T007   contract 1.1.0, connectors scaffold, kit, mock request log, event log, sync schema, settings
Phase 3  US1 connect+list  T008-T015   discover, PR reads, cache, sources service and panel          (needs Phase 2, #29)
Phase 4  US2 freshness     T016-T020   event derivation, poll job, sync now, chip                     (needs T014)
Phase 5  US3 limits/offline T021-T023  budgets, stale, perf tests                                     (needs T017)
Phase 6  US4 exclusions    T024-T025                                                                  (needs T013, T004)
Phase 7  US6 directory     T026-T030                                                                  (needs T008, T009, T017)
Phase 8  Polish            T031-T034   registrations, editions and network, AC proofs, converge
```

US3 and US4 can run beside US6 once US2's poll job exists. The two connectors (T008 to T012) parallelize fully after T001 to T003.

Smallest useful release inside F01 (the M1 spine): T001 to T003, T005 to T011, T013, T014, T016 to T018. That gives both platforms in one cache with change events and Sync now, before the chip polish, rate budgets and the directory.

## Proof for every AC

`ac-proof.json` for this feature is added by T033, when the tests exist (`check:ac` fails a declaration that points at nothing). Planned proofs, by kind:

| AC | Proof | Where |
|---|---|---|
| 1.1 | e2e (Sources panel add and list) and integration (discover both mocks within 30 s) | `e2e/sync/sources.spec.ts`; `server/test/sync-discover.test.ts` |
| 1.2 | e2e (PRs of both platforms with badge, through the API the queue will use) | `e2e/sync/queue-data.spec.ts` |
| 1.3 | unit (involvement union and upsert) and integration (repeat cycles) | `sync/test/cache.test.ts`; `server/test/sync-dedupe.test.ts` |
| 1.4 | integration (the kit and a full cycle on the mock GitHub's GHES-style base path: REST `/api/v3`, GraphQL `/api/graphql`) | `connectors/test/contract/github-ghes.test.ts` |
| 2.1, 2.2 | e2e (chip shows age; Sync now runs one poll and the chip updates) | `e2e/sync/chip.spec.ts` |
| 2.3, 2.4 | integration (fixture timeline per event kind, both mocks, exactly one event each) plus unit property tests (replay) | `server/test/sync-events.test.ts`; `sync/test/derive-events.test.ts` |
| 3.1 | integration (`rate-limited` scenario: one source partial, the other syncs) and e2e (chip text) | `server/test/sync-rate-limit.test.ts`; `e2e/sync/partial.spec.ts` |
| 3.2 | e2e (`offline` scenario: opens from cache, stale with age) | `e2e/sync/offline.spec.ts` |
| 4.1 | integration (mock request log shows no request for the excluded repo; PRs gone from reads) | `server/test/sync-exclusions.test.ts` |
| 5.1 | integration (the kit, run for every registered connector) | `server/test/registered-contracts.test.ts` |
| 6.1 to 6.3 | e2e at three viewports plus unit (linking, degrade) | `e2e/directory/*.spec.ts`; `directory/test/*.test.ts` |
| SC-F01-1, SC-F01-2 | integration timing and request-count tests | `server/test/sync-fixture-perf.test.ts`; `server/test/sync-rate-budget.test.ts` (updated) |

## Risks

| Risk | Mitigation |
|---|---|
| The mocks are approximations of the platforms (the ADO mock says so in its README), so a connector can pass and still fail live | opt-in live-API contract run (not in CI) before M1 closes; recordings scrubbed; the mock's fidelity gaps get bug issues as found |
| `updated:>=` misses changes that do not bump `updated_at` (a check run finishing, a branch-protection change) | `sync.fullRefreshEvery` re-read of open PRs; check state read on every fetch of a changed PR |
| Azure DevOps has no "updated since" filter, and the PR list's published fields (Microsoft's REST reference, 7.1) change on a push (`lastMergeSourceCommit`, `mergeStatus`), a vote or reviewer change (`reviewers`), a label, a title, a description, a draft flag or a status, and never on a comment; the thread list has no time filter either | the connector reads a PR's threads when those list fields moved and otherwise at most every `THREAD_MAX_AGE_MS` (15 minutes, each PR's turn spread across the window), keeps what the read said (activity time, mentions, comments by the user) in memory, shares one read between the change hints and the involvement of a cycle, and shares the open-PR list. Worst case: a comment on a PR that did not otherwise move is seen 15 minutes after it was posted, plus up to one poll interval (20 minutes at the default 5). What a late read finds is owed to sync as a hint with a time after sync's cursor, repeated at each poll until the cursor reaches it (sync stored it), so neither a cursor that moved nor a failed cycle loses it. GitHub is unaffected (next poll). Steady cost at 500 open PRs in 50 repos: at most 700 requests a poll, about 5,000 before |
| ADO gives no event stream: derive-by-diff is the only way, and it needs stored snapshots | D1, with replay property tests |
| GitHub secondary limits are unpublished | backoff on `Retry-After` and abuse responses; concurrency cap; `rate-limited` and `secondary-rate-limit` faults in tests |
| Identity matching by email is wrong when platforms expose different addresses or none | verified emails only, user confirmation, unlink, and a visible "unlinked" state (AC-F01-6.2) |
| Scope: the epic bundles connectors, sync, UI and identity; the five sub-issues are too big (#36 and #37 are L) | [tasks.md](tasks.md) splits them into PR-sized tasks, each one an issue after review |
| `docs/learn` walkthrough shows the Sources group and Synced chip as designs; ACs win where they differ | build to the ACs; re-take the visuals after T019 with `scripts/shoot-visuals.sh` |

## Complexity Tracking

| Item | Why | Simpler alternative rejected because |
|---|---|---|
| Hints plus derive-by-diff (D1) | one event logic for two platforms, replayable | connector-emitted events duplicate and hide state |
| Exclusions as a setting (D4) | inheritance and UI for free; honours "never read a raw setting" | a `scope_node.excluded` column re-implements the cascade |
| Identity read upward (D6) | respects tier rules without a back-edge | calling `directory` from `sync` breaks the dependency rule |
| Mock request log (D8) | the only way to prove "no request was made" | counting in the connector proves the connector, not the wire |
