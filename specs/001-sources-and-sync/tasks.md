---
description: "Tasks for F01 Sources and sync"
---

# Tasks: F01 Sources and sync

**Input**: [spec.md](spec.md), [plan.md](plan.md), [data-model.md](data-model.md)

**Epic**: [#2](https://github.com/wdonaldson/side-car/issues/2). **Synced 2026-12-16** by `/speckit-github-sync`: every task ends with its issue. New sub-issues are #230 to #247 (the numbers #240 and the gaps belong to other work); #35 to #38 and #154 are reused, and #145 (T032) keeps its existing parent #101. Issue #38 is now the poll job only (T017) ([constitution III](../../.specify/memory/constitution.md)). A task is done when the PR that says `Closes #N` merges.

**Tests**: required. Pure logic is written test-first by section; every AC gets a tagged proof `@AC-F01-x.y` (Playwright against the mocks by default; `unit`, `integration` or `check` as declared in `ac-proof.json`, added by T033). Do not tag a test with an AC until the spec is pulled and merged (it is, with this PR).

**Prerequisites outside this feature** (tracked elsewhere): the store and migration runner (#26, built), credential references and the `TokenSource` (#29, F12, **not built**: blocks T008 to T014's integration, not their contract tests), fixtures (#24), the mock platforms (#144, built), the background gate and active hours (#152, built), editions and auth (#145).

## Format: `[ID] [P?] [Story] Description (issue)`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1 connect and list, US2 freshness, US3 limits and offline, US4 exclusions, US5 contract, US6 identity

---

## Phase 2: Foundational (blocks every story)

- [x] T001 [US5] Contract 1.1.0, additive: the typed neutral model (`PullRequest`, `Thread`, `Comment`, `Check`, `Reviewer`, `Vote`, `Iteration`, `WorkItemLink`, `ChangedPath`, `PolicyRequirement`, `TeamDto`) as exported types in `packages/contracts/src/source-connector.ts`; optional `IdentityDto.email`, `displayName`, `groupsReadable`; typed errors (`RateLimitedError` with reset time, `NoAccessError`, `SsoRequiredError`); `npm run contracts:update`. Decide additive 1.1.0 versus 2.0.0 with `check:contracts` ([plan D7](plan.md#d7-contract-changes-are-additive)). (#35)
- [x] T002 [US5] `connectors` section scaffold under `server/src/sections/connectors/`: TypeBox schemas that validate every platform response before mapping, the `prdash:connectors` logger, the neutral model documented in `docs/architecture.md`. Test first for the schemas on scrubbed recordings. (#35)
- [x] T003 [US5] Extend the contract kit (`packages/contracts/src/source-connector.kit.ts`) to the typed shapes: paging, a rate-limit error carries its reset time, a read cycle makes no write call (`writeCount`), the token canary never comes back out. (#35)
- [x] T004 [P] Request log in the mocks: `GET /__mock/requests` (method, path, status, latency, auth kind, never a credential) and `DELETE` to clear, in `mocks/shared`, wired into `mocks/github` and `mocks/ado`, with tests. Needed to prove AC-F01-4.1 and SC-F01-2 ([plan D8](plan.md#d8-the-mocks-are-the-recorded-fixtures-add-a-request-log)). (#230)
- [x] T005 [P] The event log in `storage`: migration for `change_event` and `consumer_cursor`, the `EventLog` port (SQLite and in-memory), `UNIQUE (source_id, event_key)` with `ON CONFLICT DO NOTHING`, consumers read in `seq` order, a retention prune job. Test first. (#231)
- [x] T006 Sync schema migration (section `sync`) and repositories for the tables in [data-model.md](data-model.md) (owner: sync); the SQLite adapters live in `server/src/sections/storage`. They sit on the shared connection and join the caller's transaction, like the event log; there is no `UnitOfWork` implementation to register them in yet, so the registration lands with it; round-trip tests; no JSON1 queries outside `storage`. (#233)
- [x] T007 [P] `sync` settings: `registerSyncSettings` with `sync.intervalMinutes`, `sync.excluded`, `sync.rateReservePercent`, `sync.eventRetentionDays`, `sync.fullRefreshEvery`, added in `server/src/registrations.ts`; the resolver is the only reader. Default interval 5 minutes, Global, only inside active hours (owner decision). (#232)

**Checkpoint**: the contract, the section, the event log, the schema and the keys exist; both connectors can start.

---

## Phase 3: User Story 1 - Connect and list (P1)

**Goal**: add a GitHub source and an Azure DevOps source, see their organisations or projects and repositories, and see every open PR from both in one cache.

- [x] T008 [P] [US1] GitHub connector, discovery and identity: `discover` (viewer's organisations and their repos, plus the viewer's own and collaborator repos as a namespace node per owner), `getIdentity` (login, node id, email, kind), `listTeams`; the base URLs and API path prefix come from the source's `edition` profile ([plan D9](plan.md#d9-editions-cloud-in-v01-seams-for-the-rest)), so Enterprise Cloud data-residency hosts and Enterprise Server (REST `/api/v3`, GraphQL `/api/graphql`) are profiles, not branches. The kit runs for the `github.com` and the `ghes` profiles against `mocks/github`. Proof `@AC-F01-1.1`, `@AC-F01-1.4`. (#36)
- [x] T009 [P] [US1] Azure DevOps connector, discovery and identity: `discover` (projects, repos), `getIdentity` (`connectionData`), `listTeams` (the project's teams, named `[Project]\Team`; the wider security groups live behind the Graph API on another host and are not listed); `api-version` and the collection prefix are parameters, so Server (the one edition after v0.1) is a configuration of the same code. Kit green against `mocks/ado`, in the Services and Server flavours. Proof `@AC-F01-1.1`. (#37)
- [x] T010 [P] [US1] GitHub PR reads: the five involvement searches, `getPrDetail` (GraphQL review threads, issue comments, reviews, requested reviewers and teams, check runs and statuses, required checks from branch protection or rulesets, files, linked issues), `changeSource` hints by `updated:>=` from the poller's cursor (`changeSource(src, scopes, since?)`, contract 3.0.0), `rateBudget` from `x-ratelimit-*` and GraphQL cost. Mapping tests first, from scrubbed fixtures. (#36)
- [x] T011 [P] [US1] Azure DevOps PR reads: reviewer and creator searches, mentions parsed from threads, `getPrDetail` (threads with `threadContext`, iterations, policy evaluations, changes, linked work items), `changeSource` hints by status and `minTime` (with the poller's `since` cursor: open PRs read for their last change, closed ones by the platform's closing-time filter), `rateBudget` from `Retry-After` and `X-RateLimit-*`. Mapping tests first. (#37)
- [x] T012 [P] [US1] Ownership rules in the connectors: GitHub CODEOWNERS parse with last-match-wins and team resolution; ADO required-reviewer policies with path filters and group resolution, returned through `getOwnershipRules`. Matching a PR to its rules is `facts` (F04), not here. Unit tests first with the CODEOWNERS corpus. (#36, #37)
- [x] T013 [US1] Sources service and API in `sync`: add a source (validate with `getIdentity` and one `discover`, store `source` and `scope_node`, and the credential's identity in `source_identity` so mentions can be matched before the directory exists), list, rediscover, remove; `access` states per node (`no-access`, `sso-required`); the settings `ScopeTree` over `scope_node` replacing `createKeyScopeTree` in `server/src/worker-handlers.ts`. Proof `@AC-F01-1.1` (within 30 s on fixture data). Needs #29 for the token: the service asks a `SourceCredentials` port for a `TokenSource`, which #29 implements; until then the composition root passes a stub, so the routes are built and tested but not mounted in `server/src/bin/` (T031 and #29 do that). (#234)
- [x] T014 [US1] The PR cache: normalise and upsert one PR with its children in one transaction, involvement as a union across searches, one row per PR however many searches find it; a rename or transfer keeps the row and the old key (`pr_alias`), and a force push keeps the old revision. Test first. Proof `@AC-F01-1.2`, `@AC-F01-1.3`: `@AC-F01-1.3` is proven by `server/test/pr-cache.test.ts`; `@AC-F01-1.2` needs a list with the platform badge, which the queue (F02) draws, so that test proves the cache half (both platforms' open PRs in one list, each with its source) and carries no tag until the list exists. (#235)
- [x] T015 [US1] Sources panel in `web/src/sections/sync`: the source list with platform badge, add flow, discovered tree, access states; Storybook stories for each state; Playwright at 390, 768 and 1440 against the mocks. Screenshots as evidence. The shell may not import a section, so the app's entry point passes the panel to Settings (`settingsPanels`); the development server runs the real service against in-process mock platforms. Screenshots in `docs/evidence/236/`. (#236)

**Checkpoint**: US1 works on both platforms with fixture data.

---

## Phase 4: User Story 2 - Freshness and change events (P1)

- [x] T016 [US2] `derive-events.ts`, pure: the diff of a fetched detail against the stored snapshot to the events and keys in [data-model.md](data-model.md#event-keys), `backfill` on a source's first sync, `pr.discovered` instead of `pr.opened`, `pr.moved` for a rename or transfer. Test first, with a replay property test (running the same details twice, or in two orders, appends the same set). Proof `@AC-F01-2.3`, `@AC-F01-2.4`. Done: `domain/derive-events.ts` (unit proofs; the integration proofs on the mocks are T020). First sight is `pr.discovered` (first sync, `backfill`) or `pr.opened` and nothing else; the log's unique keys, not the diff, make a replay harmless. (#237)
- [x] T017 [US2] The poll job: one recurring `sync.poll` row per source with a jittered first run, `gate(job)` at source scope with the catch-up poll, `pausable`, `JobWaitError` on a missing credential; the cycle of [plan D3](plan.md#d3-the-cycle-step-by-step) with the cursor overlap, per-PR transactions, the Activity `sync` entry and `sync.cycle.*` events; a test that a cycle makes no platform write (the mock write log stays empty, FR-010); registered in `workerCompose` (`server/src/worker-handlers.ts`, `server/src/bin/worker.ts`; the `sync.reconcile` job adds one recurring job, so `server/src/sections/service/test/` counts it). Integration tests over both mocks with fixture timelines. Done: `app/cycle.ts` and `app/poll-handler.ts`; `sync.poll` and a minute-by-minute `sync.reconcile` (one row per source, even one added later) are registered in `workerCompose`; the credential seam is a stand-in that has none until #29 lands, so a poll waits for a credential and asks the platform nothing; `sync.excluded` is resolved per repo before any request (T024 adds the read-side hiding and its proof). (#38)
- [x] T018 [US2] Sync now and status: `POST /api/sync/now` (a manual job per source, bypasses the gate, joins a running poll), `GET /api/sync/status` (per source: last good sync, state, partial reason, resume time, stale age), and a WebSocket invalidation when a cycle ends (change event to UI under 1 s). Proof `@AC-F01-2.2`. Done: `sync/api/sync-handlers.ts` (a second click joins the open manual poll or the running cycle), `sync/domain/status.ts`, and the live channel in `server/src/sections/service/live.ts` (the service tails the event log every 250 ms and pushes `invalidate` with keys, no data; the launch guard runs on the upgrade). Mounted through `buildApp` options like the other routes: the real service has no database access yet, so it mounts them when it gets it. (#238)
- [x] T019 [US2] The Synced chip in `web/src/sections/sync`: states synced (time since), syncing, partial ("retrying at hh:mm"), stale (age), failed; Sync now; stories per state; Playwright at three viewports; screenshots of every state (the issue's evidence). Re-take `docs/visuals/F01-sources-and-sync/` with `scripts/shoot-visuals.sh`. Proof `@AC-F01-2.1` and `@AC-F01-2.2`. Done: `SyncChip.tsx`, `chip-state.ts`, `live.ts` (the browser end of the live channel) and `chip.css` in `web/src/sections/sync`; the shell gets one slot for it (`barStatus` in `web/src/shell/Shell.tsx`, rendered by `web/src/shell/app/TopBar.tsx`, filled in `web/src/main.tsx`, since the shell may not import a section); the development and e2e server runs the poll in its own process for it (`server/src/bin/dev.ts`, `server/src/bin/dev-sources.ts`); `e2e/sync/chip.spec.ts` proves each state at the three widths. (#239)
- [x] T020 [P] [US2] Event timeline integration tests: for each of the nine kinds in AC-F01-2.4, play it on both mocks and assert exactly one event of that kind, and exactly one event for a new comment across two polls. `server/test/sync-events.test.ts`. Proof `@AC-F01-2.3`, `@AC-F01-2.4`. Done: each kind is done to a PR by someone else through the mock's own write routes (or, where it has none, by changing the mock's world as the platform would), the user's source polls, and exactly one event of that kind is in the log, and still one after two more polls. For a reviewer added and a vote the Azure DevOps mock leaves the system thread the real service does, which the connector's change detection relies on (#369). (#237)

**Checkpoint**: US1 and US2 together are the M1 spine: both platforms, one cache, change events, Sync now.

---

## Phase 5: User Story 3 - Rate limits and offline (P2)

- [x] T021 [US3] Budgets: read each platform's headers into `rate_budget`, keep the reserve (`sync.rateReservePercent`), stop a cycle at the reserve or on a `Retry-After`, record `resume_at`, show "partial sync, retrying at hh:mm"; one source's limit never delays another. Test first for the budget arithmetic; integration on the `rate-limited` scenario and the secondary-limit fault. Proof `@AC-F01-3.1`. Done: `sync/domain/budget.ts` holds the arithmetic (`belowReserve`, `shutUntil`), tested alone; the cycle asks it before any request, so a window left below the reserve is not spent by the next scheduled poll or Sync now; a secondary limit's `Retry-After` keeps what the platform last said was left. The integration tests in `server/test/sync-poll.test.ts` cover the reserve, a primary limit, a GitHub secondary limit and an Azure DevOps throttle, each leaving the other source syncing. (#241)
- [ ] T022 [US3] Offline: start with the network down (`offline` scenario, reset and refused), open from the cache, mark data stale with its age, retry on the next tick, never block start-up on a request. Proof `@AC-F01-3.2`. (#242)
- [ ] T023 [P] [US3] Budgets as tests: replace the stand-in poll in `server/test/sync-rate-budget.test.ts` with the real poller, keeping its numbers; add SC-F01-1 (50 PRs, 5 orgs, under 30 s, on the fixture set from #24 or a generated scenario) and SC-F01-2 (steady-state share of the hourly allowance); turn the `change-event` and `offline-cache` entries in `docs/architecture/budgets.json` from coming to active. (#243)

---

## Phase 6: User Story 4 - Exclusions (P2)

- [ ] T024 [US4] Exclusions in sync: resolve `sync.excluded` per node through the settings cascade, drop excluded nodes before any request, hide their PRs in every read, keep their rows. Proof `@AC-F01-4.1` from the request log (needs T004). (#244)
- [ ] T025 [US4] Exclude controls in the Sources panel (a toggle per node, inherited state shown, "Excluded by <scope>" text), stories, Playwright at three viewports. (#245)

---

## Phase 7: User Story 6 - Identity (P1)

- [x] T026 [US6] `directory` section scaffold and migration (`platform_account`, `person`, `person_account`, `team`, `membership`, `repo_access`, and `link_refusal` for the remembered unlink), repositories, `prdash:directory` logger. Test first for the link rules. Built: migration 10 (`DIRECTORY_V10`, equal to the section's `DIRECTORY_SCHEMA` by a test), the `DirectoryStore` port in `@prdash/contracts` (`directory-store`, 1.0.0), the SQLite store in `server/src/sections/storage` (registered in the unit of work as `directory`) and an in-memory store in `server/src/sections/directory`, one behaviour suite over both, and the pure rules `emailKey`, `suggestLinks` and `canLink` in `domain/linking.ts`. T028 builds the service and routes on them. (#402)
- [x] T027 [US6] Identity capture: sync records `source_identity` and `source_group` each cycle (T017 extension); `directory` builds `platform_account` and `is_me_for` from them through `sync`'s `index.ts` and reads the authenticated identity F12 records per source (AC-F12-6.1; `directory` does not own it). `sections.json` lists `directory` as depending on `sync`, `settings` and `storage` only: if it reads F12's record directly, add `credentials` to its `dependsOn` and `docs/architecture.md` in their own PR first; the user's own account is recorded separately from a service credential ([plan D6](plan.md#d6-identity-flow)). Proof `@AC-F01-6.1`. Built: in `server/src/sections/sync`, `createIdentityCapture` (its own file, `app/identity-capture.ts`) is called once at the start of each cycle: it records the credential's identity every cycle and lists the teams once an hour, never fails the cycle, and keeps what it knew when the platform cannot be asked; a credential that cannot read groups stores none. `createIdentityReader` is the door `directory` reads through. In `server/src/sections/directory`, `createIdentityBuilder` turns that into `platform_account`, `is_me_for` (a person's credential is the owner's own account; a service or bot credential is its own account and never "me") and teams, with the credential's account a member of the teams whose readable member list names it; the other members are not accounts the directory knows yet. `DirectoryStore` 1.1.0 gained `setMe` and `retainTeams` (additive), implemented in `server/src/sections/storage`. The worker runs it as the recurring job `directory.refresh` (`server/src/worker-handlers.ts`; the pause test in `server/src/sections/service` now counts it). F12 does not record a confirmed identity yet, so `credentials` is not added to `dependsOn`: the builder reads sync's record only, and takes F12's when it exists. Proof `server/test/directory-identity.test.ts` `@AC-F01-6.1`. (#403)
- [x] T028 [US6] Linking: match by verified email, user-confirmed link, unlink that is remembered, no matching by display name; API routes. Built in `server/src/sections/directory`: `createLinkingService` (`autoLink` links accounts that share a verified email, as an `email` link; `confirm` is the user's own link and merges two people; `unlink` takes an account out, remembers the refusal against the rest of its person, and ends a person left with one account; a refusal also stops an automatic link that would put two separated accounts into one person), `candidateLinks` (the same address the platform does not vouch for: the user is asked), and `GET /api/v1/directory`, `POST /api/v1/directory/link` and `/unlink` (`routes` in `@prdash/shared`, mounted by `serviceCompose` through `server/src/sections/service`). The worker's `directory.refresh` job runs `autoLink` after each refresh. The web client methods come with T030. Proof `server/test/directory-api.test.ts` `@AC-F01-6.2`. (#404)
- [x] T029 [P] [US6] Degradation: when a credential cannot read group membership, name the features that degrade and how (`directory/degrade.ts`) and surface it on the source. Test first. Built in `server/src/sections/directory`: `degradations({ platform, groupsReadable })` returns the three features (team review requests, code owner rules that name a team, review load by team) with how each degrades and the platform's remedy, and nothing when groups are readable or the platform did not say. The directory route (`GET /api/v1/directory`) lists each source with its `degraded` entries; `serviceCompose` in `server/src/sections/service` reads `groups_readable` through sync's identity reader. The Sources panel shows them with T030. Proof `server/src/sections/directory/test/degrade.test.ts` and `server/test/directory-api.test.ts` `@AC-F01-6.3`. (#405)
- [ ] T030 [US6] Identity panel in `web/src/sections/directory`: my accounts per source, suggested links, link and unlink, the degradation notes; stories; Playwright at three viewports. (#406)

---

## Phase 8: Polish and cross-cutting

- [x] T031 [US5] Register both connectors in `server/src/registrations.ts` and add their entries to `CONNECTOR_PLATFORMS` in `server/test/registered-contracts.test.ts`, so the kit runs for GitHub and Azure DevOps in `npm run ci`. Proof `@AC-F01-5.1`. Done: `registrations.ts` registers `createGithubConnector()` and `createAdoConnector()`; `CONNECTOR_PLATFORMS` runs the kit for GitHub against the mock's Enterprise Server layout and for Azure DevOps Services against the hosted flavour, and both wirings list them. (#35, #36, #37)
- [ ] T032 [P] Editions and networks (#145): GitHub.com, Enterprise Cloud (data-residency hosts), Enterprise Server through the mock's `/api/v3` (AC-F01-1.4) and ADO Services in v0.1; ADO Server (the mock's `server` flavour) is a separate task after v0.1; HTTPS proxy and custom CA bundle honoured by one shared dispatcher in `connectors/adapters/http.ts` (decide `undici` `ProxyAgent` here and justify the dependency); an SSO-required 403 says what to do; IP allow-list documented. (#145)
- [ ] T033 Write `specs/001-sources-and-sync/ac-proof.json` for the ACs whose proofs are not Playwright tests (integration, unit, check), add the AC owner rules if any are missing, and confirm `npm run check:ac` lists every F01 AC as proven. Assert in `server/test/registered-contracts.test.ts` that no read part of a registered connector's kit fixture is unfinished (the `writes` part stays declared unfinished until F05) (the GitHub connector lands in slices, T008, T010, T012; its kit run skips what is declared unfinished until then). (#246)
- [ ] T034 Run `/speckit-converge`, file gaps as sub-issues and bugs as `type:bug` with the failed AC id, record the result in the epic's Execution block, and set the spec Status to Shipped when it reports Converged. Converge also checks the limits the GitHub connector shipped with: the search scopes (`user:`, `repo:`) have only run against the mock, so they are verified against a live GitHub or the task says why not; GitHub gives no push times (revisions carry a lower bound); a review thread reads at most 100 comments. (#247)

---

## Dependencies and order

- **T001 to T003** first, in order; **T004, T005, T007** parallel with them; **T006** needs T005 (it reuses the repository pattern) and #26.
- **US1** (T008 to T015) needs Phase 2 and, for anything that calls a platform with a credential, #29. The two connectors (T008 to T012) are parallel and could be built by two agents at once; T013 and T014 need T006; T015 needs T013.
- **US2** needs T014 and T005. **US3** needs T017. **US4** needs T013 and T004. **US6** needs T008, T009 and T017 (T026 can start after T006).
- **T031** can land as soon as one connector passes the kit, and again for the second.
- Order for one agent: T001 to T003, T005, T006, T007, then T008, T010, T013, T014, T016, T017, T018, then the same for ADO (T009, T011), then T019, T021 to T025, T026 to T030, T031 to T034.

## Issues

| Issue | Role | Tasks |
|---|---|---|
| #35 | contract and suite (reused) | T001 to T003, registration half of T031 |
| #36, #37 | GitHub and Azure DevOps connectors (reused) | T008, T010, T012, T031 / T009, T011, T012, T031 |
| #38 | the poll job only, after the split (reused) | T017 |
| #154 | directory (reused) | T026 (#402), T027 (#403), T028 (#404), T029 (#405), T030 (#406) |
| #145 | editions and networks (existing, parent #101) | T032 |
| #230 | mock request log | T004 |
| #231 | change-event log | T005 |
| #233 | sync cache schema | T006 |
| #232 | sync settings keys | T007 |
| #234 | sources service and scope tree | T013 |
| #235 | PR cache | T014 |
| #236 | Settings → Sources panel | T015 |
| #237 | event derivation and timeline tests | T016, T020 |
| #238 | Sync now and status API | T018 |
| #239 | Synced chip | T019 |
| #241 | rate budgets and partial sync | T021 |
| #242 | offline and stale | T022 |
| #243 | budget tests | T023 |
| #244 | exclusion engine | T024 |
| #245 | exclude controls | T025 |
| #246 | AC proofs | T033 |
| #247 | converge | T034 |

Blockers are written in each issue (`Blocked by #N`) and carried by the `blocked` label; #29 (credentials) blocks #234, #36, #37 and #38. Run `/speckit-converge` at the end of each user-story phase; what it appends is built before the next phase.

**Format check**: every task line above ends with its issue reference. None carries scope that is not in the epic's ACs or in a prerequisite it names.

## Phase 9: Convergence (first user story, T008 to T015)

Appended by `/speckit-converge` on the first story. Checked: the four acceptance scenarios, FR-001, FR-004, FR-008, FR-010, the plan's connector and sync decisions and the constitution's secrets, loopback, mocks and every-screen rules. Not gaps (owned by tasks that are still open): AC-F01-1.2 end to end and AC-F01-1.3 across repeated polls need the poll job and the queue (T017, F02); AC-F01-1.4 is T032; `unfinished` parts in the kit are T033. Justified additions, no task: the development server's mock-backed sources service and the Settings `settingsPanels` slot (the shell may not import a section).

- [x] T035 Adding or rediscovering a source answers 500 when a scope key is held by another platform id; answer 409 `key-clash` with a reason, keep the stored tree, test first per AC-F01-1.1 (contradicts). Done: the clash is found before any write (`findKeyClash`), so the stored tree is untouched; a repository deleted and created again under the old name is not a clash. (#305)
- [ ] T036 Mount the sources routes in `server/src/bin/` with the credentials section's token source once #29 lands, per AC-F01-1.1 (partial). (#306)
- [x] T037 GitHub: page review-thread comments past the first 100 per FR-004 (partial). Done: a follow-up query per 100 comments (`node(id:)`, with its cost reported), up to 50 pages a thread with a warning past that; the mock pages comments 100 at a time as GitHub does. (#307)
- [x] T038 GitHub: verify the `user:` and `repo:` search scopes against a live GitHub, or record why not, per plan: involvement searches (partial). Done: checked live once on github.com (owner decision); result in the spec's Platform notes and the connectors skill. (#308)
- [x] T039 Azure DevOps: external PR statuses, thread `outdated`, vote time, and the recorded cost of the change hints per FR-004 (partial). Done: statuses as checks; `outdated` derived from later iterations' changes (the mock gains thread iteration context, `$compareTo` and statuses); the cost and the missed late comments are in the connectors skill. The vote time stays a lower bound, documented, because a "time unknown" flag needs a storage migration and a contract change: not part of this task. (#309)
- [x] T040 Azure DevOps: security groups and their members through the Graph API per FR-009 (partial). Done: the hosted service's Graph API (own host, `graphRoot`) for a project's security groups and their members; `groupsReadable` from one Graph read; the mock gains groups, the Graph routes and a PAT without the scope. (#310)

**Second pass** (`/speckit-converge` on the first story, after T035 to T040 landed): converged except for items blocked outside the feature. T036 (#306) is blocked by #29 (credential references, F12): the sources routes cannot be mounted without the credentials section's token source. Nothing else is unmet: AC-F01-1.1 is proven (service, HTTP and Playwright at three viewports), and the other ACs belong to the open tasks named above. Known limits kept as documented, not gaps: GitHub gives no push times; Azure DevOps misses late comments on PRs closed before the cursor, reads the vote time as a lower bound, and takes a personal access token only.

## Phase 10: Convergence (second user story, T016 to T020)

Appended by `/speckit-converge` on the second story. Checked: the four acceptance scenarios (AC-F01-2.1 to 2.4), FR-003, FR-005, FR-010, FR-011, the plan's poll, event and cache decisions (D2 to D5), ADR-0008 and the constitution's secrets, read-only and every-screen rules, against the code on `main` and the tests that prove it.

- [x] T041 Mount `GET /api/v1/sync/status`, `POST /api/v1/sync/now` and the live channel in the running service (`startService` in `server/src/sections/service/process.ts`, wired from `server/src/bin/service.ts` and `server/src/bin/foreground.ts`): open the database, build the stores, the job queue admin and the change-event log, and pass `sync` and `live` to `buildApp`; test first through `startService` with a worker on a temporary data directory, per AC-F01-2.1 and AC-F01-2.2 (partial). Done: `serviceCompose` (`server/src/service-handlers.ts`) builds the stores, the job queue and the event log on the service's own connection, `startService` takes it as `compose` and opens the database only when one exists (the service never migrates), and `bin/service.ts` and `bin/foreground.ts` (`npm start`, `prdash run`) pass it; the tests run the real service and a real worker on one data directory against the mock GitHub, and the foreground process serves the status too. The service holds no credential. (#379)
- [ ] T042 Give the worker the credentials section's token source in `server/src/bin/worker.ts` (the `credentials` seam of `workerCompose` in `server/src/worker-handlers.ts`) so scheduled polls run, once #29 lands; no token reaches the cache, logs or API, per FR-003 (partial). (#380)
- [x] T043 Assert in `server/test/sync-events.test.ts` that the cached PR holds the new comment after the poll, on both mocks, and that a second poll leaves one event, per AC-F01-2.3 (partial). Done: both comment tests find the PR in the cache after the first poll, see the comment absent, and after the poll that reads it see it present and one event. (#381)
- [x] T044 Prove the live channel from a browser in `e2e/sync/chip.spec.ts`: the page opens `/api/v1/live` with its cookie, receives `hello`, and the chip updates from an `invalidate` inside two seconds with the refresh timer set long, at 390, 768 and 1440, per AC-F01-2.2 and FR-011 (partial). Done: the test starts the poll through the API, not by clicking, so only the socket can tell the chip; it sees the `hello`, an `invalidate` carrying `sync.status`, the socket address carrying no token (the cookie does), and the chip go to synced in under a second against the 30 s timer, at the three widths. (#382)

**Result** (`/speckit-converge` on the second story, run from `main` after T016 to T020 landed): four tasks appended; no constitution violation. T042 (#380) is blocked by #29 (credential references, F12), like T036 (#306): without a token source no source syncs in the packaged app. The change events, the cache, the status and Sync now, the live channel and the chip are proven against both mocks (T016 to T020, the 22 timeline cases, status and live tests, and the chip at three widths); T041 is what puts the status, Sync now and live routes in the running service. Known limits kept as documented, not gaps: GitHub gives no push times, and the Azure DevOps vote time is a lower bound.

## Phase 11: Convergence (second user story, second pass)

Appended by `/speckit-converge` on the second story after T041, T043 and T044 landed. Checked: AC-F01-2.1 to 2.4, FR-003, FR-005, FR-010, FR-011, the plan's poll, event, cache and live-channel decisions (D2 to D5), ADR-0008 and the constitution's secrets, read-only and every-screen rules, against the code on `main`. One gap found, no constitution violation.

- [x] T045 Give the foreground worker the registered connectors: `server/src/bin/foreground.ts` builds `workerCompose` without `connectors`, so under `npm start` and `prdash run` Sync now queues a poll that no connector can run, while `server/src/bin/worker.ts` (PM2) passes them; pass `connectors` in `foreground.ts` and test first in `server/src/sections/service/test/foreground.test.ts` that the foreground worker polls a source through the mock GitHub, per AC-F01-2.2 (partial). Done: `foreground.ts` passes `connectors` to `workerCompose`, and `server/test/foreground-sync.test.ts` fails if either bin drops them. What a poll does with the connector is not visible while the registry is empty (T031 registers the GitHub connector), so the end-to-end proof, a source on the mock GitHub polled by the foreground worker, lands with T031. (#396)

**Result** (`/speckit-converge` on the second story, second pass, run from `main` after #387): one task appended. The status, Sync now and the live channel are mounted in the PM2 service and in foreground mode (T041) and proven end to end: a real service and worker on one data directory, the browser's socket and chip at three widths (T044), the cached comment and one event on both mocks (T043), the nine event kinds (T020). T042 (#380) stays blocked by #29 (credential references, F12), like T036 (#306): without a token source no source syncs in the packaged app. Known limits kept as documented, not gaps: GitHub gives no push times, and the Azure DevOps vote time is a lower bound.
