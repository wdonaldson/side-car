---
description: "Tasks for F04 Provenance and ownership (v0.1: #49 and #50)"
---

# Tasks: F04 Provenance and ownership

**Input**: [spec.md](spec.md), [plan.md](plan.md), [data-model.md](data-model.md)

**Epic**: [#5](https://github.com/wdonaldson/side-car/issues/5). **Planned 2026-12-17 for the v0.1 issues only**: #49 and #50. #51 (Assign owner, M2) is not planned here; AC-F04-2.4 and AC-F04-3.2 have no sub-issue (spec question 3). Tasks end with the issue they serve `(#N)`; the github-loop sync of tasks to issues, the epic's Execution block and the board status are **not written yet: they wait for the PO's approval of the plan**.

**Tests**: required. Pure logic is test-first by section; every AC has a tagged proof `@AC-F04-x.y` (see [plan.md](plan.md#proof-for-every-ac)).

**Prerequisites outside this feature**: [plan.md, Dependencies](plan.md#dependencies-on-other-sections). **Phase 4 is blocked until F17 T015 and T016 (another agent: `server/src/sections/ranking` and `packs/builtin.json`) are merged**; no task in Phases 1 to 3 edits either.

## Format: `[ID] [P?] [Story] Description (ACs, slice)`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1 see the agent and who directed it, US2 unowned agent PRs, US3 risk tier; foundation and polish tasks have none
- Constrained fields are cited as `data-model.md` followed by the table and field.

---

## Phase 1: Foundation (blocks every story)

- [x] T001 [P] The neutral model and the trailer extractor, test first: `packages/contracts/src/source-connector.ts` gains `PullRequest.assignees` and `PullRequestDetail.commitTrailers` (optional; `SOURCE_CONNECTOR_CONTRACT_VERSION` stays 4.1.0, no bump before v0.1 (D8); [data-model.md](data-model.md#neutral-pr-model-two-additive-fields-packagescontractssrcsource-connectorts)); `server/src/sections/connectors/domain/trailers.ts` is the pure extractor ([plan.md D6](plan.md#d6-trailer-extraction-bounded-deterministic-untrusted)) with a table test of valid trailers, signature lines, hostile text, the 200-character and 50-line bounds, and no catastrophic input (#49)

- [x] T002 [P] The engine can run a provider above another: `packages/contracts/src/criteria.ts` (`FactProvider.stratum?` and an optional `provideAbove(pr, principal, into, lower)` that is given a read-only lower-strata view; a change to `provide`'s signature would be breaking) and `server/src/sections/criteria/domain/engine.ts` (`buildSnapshot` runs providers stratum by stratum; a failure still makes only its own facts `unknown`); `catalogue.ts` gains `author.accountKind`, `assignees`, `author.agentRule`, `risk.matchedPath` (`FACT_CATALOG_VERSION` stays 1.0.0); `schema.ts` gains `agent-detector` `then.type?` (`CRITERIA_SCHEMA_VERSION` 1.2.0); tests: a stratum-1 provider reads a stratum-0 value, cannot fill another provider's fact, an old provider is unchanged, a stored criterion without `type` stays valid (#49) — files in `server/src/sections/criteria` only; says on its PR that it touches no ranking or pack file

- [x] T003 [P] The cache carries them: migration in `server/src/sections/sync` for `pull_request.assignees` and `pull_request.commit_trailers` (nullable; NULL means not known), the store reads and writes them in `server/src/sections/storage/adapters/sqlite-pull-request-store.ts` and the memory store, and a one-time `provenance` re-read cursor marks open PRs for one detail refresh; test: an old row reads NULL, an empty list round-trips as empty, the cursor re-reads once (#49)

- [x] T004 [P] GitHub: `server/src/sections/connectors/adapters/github` reads `assignees` from the PR payload and, when the head SHA changed and the rate reserve allows, `GET pulls/{n}/commits` (first 100), extracts trailers with T001's function; `mocks/github` scenario gains commits with trailers and assignees (mocks only); tests over the mock: trailers present, none, unread because of the reserve (absent) (#49)

- [x] T005 [P] Azure DevOps: `server/src/sections/connectors/adapters/ado` reads the PR's commits and extracts trailers; a comment the list truncates makes `commitTrailers` absent for that PR; `assignees` stays absent (the platform has none); `mocks/ado` scenario gains commits with trailers, one with a truncated comment; tests over the mock (#49)

**Checkpoint**: the platform data and the engine hook exist; no fact is filled yet; `npm run ci` green; the contract changes are MINOR.

## Phase 2: User Story 1 and 2, detection and the accountable human (#49)

- [x] T006 [US1] `facts.pr`, the stratum-0 provider in `server/src/sections/facts/app/pr-provider.ts`, test first: `platform`-independent plain facts from `PrCache` (`headBranch`, `labels`, `author.login`, `author.accountKind`, `assignees`, `commits.trailers`), NULL columns as `unknown`; registered in `server/src/fact-providers.ts` for the installed composition only (the fixture bridge stays dev and e2e; plan D3); `server/src/sections/criteria/domain/catalogue.ts` records `facts` as the owner section of these facts (it was `sync`) (AC-F04-1.1) (#49)

- [x] T007 [P] [US1] The pure provenance resolution in `server/src/sections/facts/domain/provenance.ts`, test first, by tables: highest confidence wins, ties to the earlier criterion, `then.type`, `human` only when `accountKind` is `person` and every detector was evaluated, `unknown` otherwise, the accountable-human rule (person author; person assignee; empty only when known; GitHub unknown versus Azure DevOps empty, question 2), an assignee that is a bot or a team (AC-F04-1.1, AC-F04-2.1) (#49)

- [x] T008 [US1] `facts.provenance`, the stratum-1 provider in `server/src/sections/facts/app/provenance-provider.ts`: evaluates the enabled `agent-detector` criteria at the PR's scope by compiling each (the provider holds a compile-only engine, so it needs no handle on the engine that registers it) and judging it over the stratum-0 facts it is given, resolves with T007, fills `author.type`, `author.agentName`, `author.agentRule`, `author.accountableHuman`; registered in `server/src/fact-providers.ts`; the proof `@AC-F04-1.1` runs one PR per detection rule (bot author, trailer, branch prefix, label) and one human PR over **both** mock platforms and asserts the agent name and the rule (AC-F04-1.1) (#49)

- [x] T009 [P] [US1] The edge-case proofs in `server/src/sections/facts/test/provenance-edge-cases.test.ts` (through the provider and the engine; `provenance.test.ts` holds the pure tables of T007): a person's PR with an agent trailer is an agent PR owned by the person, a human onto an agent branch stays agent-authored, an agent PR opened through a bot account by a person, a rule overridden at one repo scope changes that repo's answer only, a disabled rule, a missing fact gives `unknown` not `human`, hostile branch, label and trailer text matched literally and never interpreted (AC-F04-1.1, AC-F04-2.1) (#747)

- [x] T010 [P] [US1] The benchmark and the no-write proof: `bench:provenance` beside F17's `bench:criteria` (500 PRs add under 25 ms, fails the build), and `server/test/provenance-no-write.test.ts`: over the mock platforms' write logs and request logs, a sync, a snapshot build and a rule edit send no write (FR-011, FR-012) (#748)

## Phase 3: User Story 3, risk tiers (#50)

- [x] T011 [P] [US3] The pure risk resolution in `server/src/sections/facts/domain/risk.ts`, test first, by tables: the highest matching tier wins whatever the order (D1), the first rule at that tier is the rule, overlapping rules, no match is `unknown` and never `low`, an `unknown` rule with a higher tier makes the tier `unknown`, equal or lower does not, `then.rule` and the matched path from the explanation's trace, a content match has no path (AC-F04-3.1) (#50)

- [x] T012 [US3] `facts.risk`, the stratum-2 provider in `server/src/sections/facts/app/risk-provider.ts`: evaluates the enabled `risk-tier` criteria at the PR's scope, resolves with T011, fills `risk.tier`, `risk.ruleMatched`, `risk.matchedPath` (reads `explain` for the one matched rule only); registered in `server/src/fact-providers.ts`; `server/src/sections/criteria/domain/catalogue.ts` says `risk.tier` is the highest matching tier (D1) (AC-F04-3.1) (#750)

- [ ] T013 [US3] The proof `@AC-F04-3.1` over both mock platforms: PRs touching a sensitive path, only source, only docs, overlapping rules, a low rule listed before a high one; the highest match sets the tier and `risk.matchedPath` is a changed path that matches; a rule overridden at a repo changes the tier and the rule; the conservative unknown when a content rule could not be evaluated; a renamed file matches on its old path (AC-F04-3.1) (#751)

**Checkpoint (end of the build that needs no ranking file)**: `author.*` and `risk.*` answer for real PRs on both mock platforms through the engine; nothing visible has changed. PO review of the PR set; **the queue-side phase below stays blocked until F17 T015 and T016 are merged.**

## Phase 4: Queue side (blocked until F17 T015 and T016 are merged)

- [x] T014 [US1] [US3] Stop bridging `author.*` and `risk.*` in the installed composition: `server/src/sections/ranking/adapters/cache-queue.ts` and `queue-facts.ts` read the engine's facts (a queue engine composed in `server/src/service-handlers.ts`) instead of the non-person guess ("owner unknown", risk `unknown`), the fixture bridge no longer provides them in the installed composition; `resolveTier` in `server/src/sections/ranking/adapters/engine-views.ts` is replaced by `resolveRisk` (`facts/domain/risk.ts`); the queue's author has two more kinds, `bot` and `unknown` (`packages/shared/src/api.ts`, `web/src/sections/ranking/queue-model.ts`); the queue's parity test over the built-in views still passes (AC-F04-1.2, AC-F04-2.1) (#752)

- [ ] T015 [US1] Blocked until F17 T016. Pack version 3 in `packs/builtin.json`: `then.type: 'bot'` on `agent.dependabot` and `agent.renovate` (question 1, unless the PO chooses `agent`), any missing agent names, and the pack-version check; the only edit to the pack (AC-F04-1.1) (#753)

- [ ] T016 [US1] [US2] [US3] Blocked until T014. The web: the Author column shows the agent and "for <name>" (a directory person's name when linked, otherwise the platform account), a PR whose type is unknown says "author type not known", the "no owner" badge, the risk tag with its rule's name and, in the Why popover, the matched path; the Unowned view's hint counts PRs left out as unknown; `web/src/sections/queue` only, shared primitives and tokens, no motion (AC-F04-1.2, AC-F04-2.1, AC-F04-3.1) (#754)

- [ ] T017 [US1] [US2] Blocked until T016. Playwright proofs `@AC-F04-1.2` and `@AC-F04-2.1` against the mock platforms at 390, 768 and 1440 with axe: the Author column, the badge, the Unowned and Agent-authored views, the not-known cases; screenshots saved for the visuals (AC-F04-1.2, AC-F04-2.1) (#755)

- [ ] T018 [US3] Blocked until T016. Playwright proof for the risk tag and its rule at three viewports, including the overridden rule and the unknown tier (AC-F04-3.1) (#756)

## Phase 5: Polish

- [ ] T019 [P] The live-check item for the coordinator's run: do Azure DevOps commit comments arrive whole in the commits list; does the real GitHub commits read stay inside the rate reserve at the pilot's PR volume; record the answers in `docs/` and in plan D4 (#757)

- [ ] T020 [P] Docs: the learn page's "Ranking and provenance" section describes detection, the accountable human and the risk rule in the app's words; the criteria guide gains the new facts (`author.accountKind`, `assignees`, `author.agentRule`, `risk.matchedPath`) and the `then.type` field (#758)

- [x] T021 Retake `docs/visuals/F04-provenance-and-ownership/` from the running app (`scripts/shoot-visuals.sh`); close with an analysis pass: every AC in the spec has a task and a proof, no task edits a file it does not own, the PR set is green (#759)

- [x] T022 [US1] `facts.provenance` takes `personOf` (the optional dependency T008 left): `server/src/sections/directory/app/person-of.ts` answers from the directory's links and the composition (`service-handlers.ts`, `fact-providers.ts`) passes it, so `author.accountableHuman` is the directory person id when the platform account is linked to a person, else the account; test first with a linked and an unlinked assignee on both platforms (AC-F04-1.2) (#760)

- [ ] T023 [US1] The trailer rule matches the trailer key at the start of a line, not as a substring: a match for `commits.trailers` that reads lines (so `Not-Co-Authored-By: Claude` no longer matches `Co-Authored-By: Claude`) and the pack's `agent.claude-trailer` using it; a pack change in `packs/builtin.json`, done after F17's pack 2.1.0 (#762) merges so the pack does not clash; test first through the provider on both platforms with look-alike trailers (AC-F04-1.1) (#767)

- [x] T024 [US1] [US3] `facts.provenance` and `facts.risk` read the criteria in force once per scope for one snapshot build, not once per provider per PR: a short-lived per-scope, per-person memo (`server/src/sections/facts/app/criteria-memo.ts`, used in `service-handlers.ts`; Focus builds a snapshot per PR and must not pay the settings resolution each time), let go when the criteria service commits a change (`onChange` in `server/src/sections/criteria/app/service.ts`) and after five seconds as a backstop, so a rule edit shows on the next build; test first: two providers and ten PRs in one repo ask the criteria service once, and an edit between builds is seen (AC-F04-1.1, AC-F04-3.1) (#768)

- [x] T025 [US3] The queue's views read the row's own risk tier, from `facts.risk` at the repository's scope, (`ReviewFacts.risk`, set in `server/src/sections/ranking/adapters/cache-queue.ts`) instead of working it out again from the rules at the Global scope in `server/src/sections/ranking/adapters/engine-views.ts`, so a repository-level override of a risk rule changes the row and the fast-path view together; the fixture queue, which has no engine, keeps working the tier out so the parity test over the built-in views still passes (AC-F04-3.1) (#772)

---

## Dependencies and order

- T001, T002, T003 in parallel; T004 and T005 need T001; T006 needs T002, T003, T004, T005.
- T007 (pure) needs only T002's types and can start with T006.
- T022 needs T008 and the directory's link service. T008 needs T006, T007; T009 and T010 need T008. T011 needs T002; T012 needs T006, T011; T013 needs T012.
- **Phase 4 needs F17 T015 and T016 merged**; T014 first, then T015 (also needs T016 of F17), T016 needs T014, T017 and T018 need T016.
- Phase 5 after the build tasks; T019 is the coordinator's live run.

## Analysis (2026-12-17, recorded with the plan)

- Every AC the plan builds has a task and a proof: AC-F04-1.1 (T008), 1.2 (T017), 2.1 (T017), 3.1 (T013, T018). Not planned and why: AC-F04-2.2 and 2.3 (#51, M2), AC-F04-2.4 and 3.2 (no sub-issue; question 3).
- No task edits `server/src/sections/ranking` or `packs/builtin.json` before F17 T015 and T016 merge; T002 touches the criteria engine and catalogue only, which those tasks do not edit by their text.
- Task order matches the plan's dependencies; no cycle. Every task ends with an issue.
- No client or company name appears in a rule, default or fixture; the agent names used are the public ones already in the pack.
- Open and owner-only: spec questions 1 to 4.

## Analysis (closing pass, 2026-12-18, T021)

The visuals in `docs/visuals/F04-provenance-and-ownership/` were retaken with `scripts/shoot-visuals.sh` from the walkthrough: the Author column with the agent and "for <name>", the "no owner" tag, the risk tag and the Ranking and provenance panel agree with the spec's words. Against the spec, the plan and the PRs:

- **Every AC the plan builds has a task and a tagged proof.** AC-F04-1.1: T008, T009, T010 (`provenance*.test.ts`, `provenance-no-write.test.ts`), T006 and T023 (the trailer rule). AC-F04-1.2: T016 and T017 (`e2e/ranking/provenance-author.spec.ts`, `provenance.test.tsx`), T022 (the directory's person). AC-F04-2.1: T007 and T009, T016 and T017 (the badge, Unowned and Agent-authored views, the not-known cases). AC-F04-3.1: T011, T012 and T013 (both mock platforms, the `risk-lab` scenario), T016 and T018 (`e2e/ranking/risk.spec.ts`); bugs #918 (a renamed file's old path), #921 (the row carries the rule and path as fields) and #925 (a content match hides the path that also matched).
- **Not planned, and why:** AC-F04-2.2 and 2.3 (#51, M2), AC-F04-2.4 and AC-F04-3.2 (no sub-issue; spec question 3). Unchanged.
- **No task edited a file it did not own.** T016's line named the wrong folder and was corrected to `web/src/sections/ranking`; T023 edits one built-in pack file (`packs/builtin/0460-agent.claude-trailer.json`) at the PO's order, and its version 2 is why T015's pack version 3 must merge after it. The pack is one file per criterion now, so T015's text (`packs/builtin.json`) is out of date: it is `packs/builtin/0430-agent.dependabot.json` and `0440-agent.renovate.json`.
- **Open at this pass:** T015 (#753, blocked on F17 T016 and assigned by the PO); T019's live answers (the item is written; the coordinator's run records them); the PR set (#910, #914, #916, #917, #919, #920, #923, #926, #927, #928) is approved or in review and queued behind #762, not merged yet.
- Nothing in a rule, fixture, doc or visual names a client or company.
