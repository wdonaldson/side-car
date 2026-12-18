# Implementation Plan: F04 Provenance and ownership

**Branch**: `f04-spec` (planning) | **Date**: 2026-12-17 | **Spec**: [spec.md](spec.md) | **Epic**: [#5](https://github.com/wdonaldson/side-car/issues/5)

**Input**: [spec.md](spec.md), the F00 foundation, F01, F02, F03 and F17 as built on `main`, [ADR-0014](../../docs/adr/0014-criteria-engine.md), [ADR-0013](../../docs/adr/0013-extension-registry-and-versioning.md).

**Status**: proposed. **Do not build until the PO approves this plan** (the four open questions in the spec have defaults the plan follows). Scope: the v0.1 issues #49 and #50 only.

## Summary

F04 makes "who wrote this PR, and who is accountable for it" and "how risky is it" **facts**, answered once, so the Full queue, Focus, the fast path and bulk approve all read the same thing. Nothing here is a screen of its own.

1. **Two fact providers in `facts`** (tier 4): `facts.provenance` fills `author.type`, `author.agentName`, `author.agentRule` and `author.accountableHuman` by evaluating the enabled `agent-detector` criteria; `facts.risk` fills `risk.tier`, `risk.ruleMatched` and `risk.matchedPath` by evaluating the enabled `risk-tier` criteria, first match wins. Rules are criteria data (the pack's defaults, edited in Settings, overridable per scope); the providers hold no rule of their own.
2. **A stratum-0 provider, `facts.pr`**, that publishes the PR's own plain facts nobody provides in the installed app today (`headBranch`, `labels`, `author.login`, the new `author.accountKind`, `assignees` and `commits.trailers`), because a detector can only read what a provider has filled.
3. **Two additive engine changes** so providers can depend on lower-stratum facts: a provider may declare a `stratum` and is given a read-only view of the facts the lower strata produced; the catalogue gains four facts; the `agent-detector` `then` gains an optional `type`.
4. **Two additive data changes** at the platform edge: the neutral PR carries `assignees`, and the PR detail carries the commits' **trailer and signature lines** (one extra bounded read per PR detail refresh).
5. **The queue side** (the Author column "agent for <name>", the no-owner badge, the risk tag with its rule and path, retiring ranking's bridge for these facts, pack version 3) is a **separate later phase blocked on F17 T015 and T016**, which another agent is building in `server/src/sections/ranking` and `packs/builtin.json`. This plan edits neither until they merge.

What exists: the criteria engine, catalogue, explainer and floors; the `agent-detector` and `risk-tier` kinds with their validators; nine detectors and three risk rules in the pack; the views "Unowned agent PRs" and "Agent-authored"; `facts/domain/ownership.ts`; the file and content providers; the neutral PR model and both connectors; the queue's cache adapter, which shows any non-person author as an agent "owner unknown" and risk as `unknown`.

## Technical Context

**Language/Version**: TypeScript 5.x strict on Node.js 22; the existing npm workspace.

**Primary Dependencies**: none new.

**Storage**: SQLite through the storage ports. One migration, owned by `sync`, adds two nullable columns to `pull_request` (`assignees`, `commit_trailers`). No table holds a verdict.

**Testing**: Vitest per section, test-first for the pure logic (the trailer extractor, the detector resolution, the accountable-human rule, the risk resolution including the conservative unknown); the proofs run over the mock GitHub and the mock Azure DevOps; Playwright for the queue slice (Phase 5).

**Target Platform**: as F00.

**Performance Goals**: 500 PRs add under 25 ms to the engine's own evaluation (FR-012); one extra bounded read per PR detail refresh, inside the sync budget.

**Constraints**: no write anywhere; commit text is untrusted data (extracted lines only, matched literally, never logged); no client or company name in a rule, a default or a fixture; AI never an input; `unknown` stays `unknown`; no edit to `server/src/sections/ranking` or `packs/builtin.json` before F17 T015 and T016 merge.

**Scale/Scope**: hundreds of PRs, nine detectors, three to ten risk rules.

## Constitution Check

The spec's check holds; the plan adds nothing that conflicts. Principle I is served by the floors (fast path and bulk approve refuse on an `unknown` author type or risk tier). Principle V: trailer text is bounded, extracted and matched with `containsAny` only. Principle VII: rules are criteria; the providers are the extension point. The two additive engine and contract changes are MINOR bumps.

## Project Structure

```text
packages/contracts/src/source-connector.ts          # + PullRequest.assignees, PullRequestDetail.commitTrailers (MINOR)
packages/contracts/src/criteria.ts                  # + FactProvider.stratum?, ProvideContext (lower-stratum view) (additive)
server/src/sections/criteria/domain/
  catalogue.ts                                      # + author.accountKind, assignees, author.agentRule, risk.matchedPath (`FACT_CATALOG_VERSION` stays 1.0.0: `check:contracts` counts a change to it as breaking)
  schema.ts                                         # agent-detector then.type? (1.2.0)
  engine.ts                                         # buildSnapshot runs providers stratum by stratum
server/src/sections/connectors/
  domain/trailers.ts                                # pure: commit messages -> trailer and signature lines
  adapters/github/…  adapters/ado/…                 # assignees (GitHub); commits read and trailers (both)
server/src/sections/sync/                           # migration + store columns; one-time re-read cursor
server/src/sections/facts/
  domain/provenance.ts  domain/risk.ts              # pure resolution (test first)
  app/pr-provider.ts  app/provenance-provider.ts  app/risk-provider.ts
server/src/fact-providers.ts                        # three registrations
mocks/github, mocks/ado                             # scenario: commits with trailers, assignees (mocks only)
-- Phase 5, blocked on F17 T015/T016 --
server/src/sections/ranking/adapters/cache-queue.ts, queue-facts.ts   # stop bridging author.* and risk.*
packs/builtin.json                                  # pack version 3 (then.type, agents)
web/src/sections/queue/…                            # Author column, badge, risk tag, provenance section
```

**Structure Decision**: all new logic is in `facts` (it already owns the file, content and ownership facts and sits above `sync` and `criteria`). The edge changes are in `connectors` and `sync`; the engine change is the smallest that lets one provider read another's output.

## Design decisions

### D1. Risk and agent authorship are fact providers, rules are criteria

The brief and ADR-0014 say the same: a provider fills facts, a criterion decides. `facts.provenance` and `facts.risk` only **evaluate the enabled criteria of their kind** (through the engine's `evaluateSync`) and **resolve** the answers (highest confidence, first match, the accountable-human rule). They hold no pattern, prefix or path. Defaults live in `packs/builtin.json` as data the user can edit; no client names. "Each rule is a setting" and "overridable per scope" are therefore the `criteria` collection's existing cascade: no new settings key. A test overrides one rule at a repo scope and shows the PR's tier and rule change.

### D2. Providers need the facts below them: strata for providers (additive engine change)

Today `buildSnapshot` runs every provider in parallel into separate maps, so a provider cannot read another's output, and the detectors read `headBranch`, `labels`, `commits.trailers` and `author.*` while the risk rules read `files` and `content.*` (stratum 1). The engine already orders **criteria** by fact stratum (`strata.ts`). The change: `FactProvider` gains an optional `stratum` (default 0, or the maximum of its declared facts' catalogue strata), and `buildSnapshot` runs the providers one stratum at a time, giving a provider that has the new optional `provideAbove(pr, principal, into, lower)` (used in place of `provide`, which it leaves a no-op) a **read-only view of the values the lower strata produced**. (Built as a new optional member, not a fourth argument to `provide`: `check:contracts` counts a changed signature as breaking, a major bump of the criteria schema that would reject every stored criterion.) Existing providers have no `provideAbove` and keep working; a provider failure still turns only its own facts `unknown`. The snapshot is built once and cached per PR and scope as today. A test proves a stratum-1 provider sees a stratum-0 value and cannot write another provider's fact. **Edits**: `engine.ts`, `contracts/criteria.ts`. Agent B's tasks T015 and T016 do not touch these files by their text; the plan's first engine task says so on its PR.

### D3. The stratum-0 plain facts need a provider (`facts.pr`)

The catalogue defines `headBranch`, `labels`, `author.login` and the rest, but in the installed app only ranking's fixture bridge (F17 T015) fills them. Putting them in `facts.pr` (reading `PrCache`) makes the detectors work on real PRs and lets the bridge be retired fact by fact (the plan's Phase 5). It sits in `facts`, not `sync`, because a provider needs the catalogue and `sync` (tier 3) may not depend on `criteria`. `commits.trailers` is read from the cached `commit_trailers`; absent (NULL) is `unknown`, never an empty list. **Until Phase 5, two providers must not own one fact**: the fixture bridge stays registered in the dev and e2e compositions only, and `facts.pr` is registered in the installed composition, as the F03 plan did for its fixture provider.

### D4. What each platform can say, and what it cannot

| Evidence | GitHub | Azure DevOps | When it cannot be known |
|---|---|---|---|
| Account kind | `user.type` (`Bot`) maps to `bot`; a `[bot]` login | identity container or service flag maps to `service` | `unknown` |
| Trailers | `GET pulls/{n}/commits` (100 max), parsed by the shared extractor | `pullRequests/{id}/commits`; a truncated comment gives `unknown` for the PR | `commits.trailers` `unknown` (NULL) |
| Branch, labels | in the PR payload | in the PR payload | present |
| Assignees | `assignees` in the PR payload (free) | no field: `assignees` `unknown` | `unknown` |

The commits read is one request per detail refresh, **only when the head SHA changed** (the detail is keyed by head), inside the sync budget and the rate reserve; over budget the PR keeps its previous trailers or, with none, NULL. An Azure DevOps comment may be truncated in the list endpoint: this is the one **verify-live** item (a task for the live check, run by the coordinator), with the safe fallback `unknown`. The checks are written: [part 12 of the Azure DevOps live check](../../docs/connectors/ado-live-check.md) (do commit comments arrive whole) and [part 6 of the GitHub live check](../../docs/connectors/github-live-check.md) (does the commits read stay inside the rate reserve at the pilot's PR volume). **Answers: not recorded yet**; they are filled in the tables of those two documents when the coordinator runs them, and this paragraph is then updated with what was found.

### D5. Resolution rules (pure, test first)

- **Agent**: of the detectors that are `true`, the highest `then.confidence` wins; ties go to the earlier criterion in the pack's order. `author.agentName` is its `then.agent`, `author.agentRule` its id; `author.type` is its `then.type` (default `agent`). If none is `true` and any is `unknown`, `author.type` is `unknown` (a `human` answer needs every detector evaluated).
- **Accountable human**: only for `agent` PRs: the author when `author.accountKind` is `person`; else the first person assignee; else, when assignees are known, empty (unowned); else `unknown`, except on Azure DevOps (question 2: empty). An assignee that is `service`, `bot` or a team is not a person.
- **Risk**: the highest tier among the criteria that are `true` is the tier (D1), the first criterion at that tier is the rule; an `unknown` rule whose tier is higher than that one makes the tier `unknown` (question 2); no `true` is `unknown`, never `low`. `risk.matchedPath` is the first matching path from the explanation's trace (the engine's `explain` is on-demand, so the provider reads it only for the one matched rule).
- The engine's code floors still apply on top (the risk-tier floor; the fast path and bulk approve refuse on `unknown`).

### D6. Trailer extraction: bounded, deterministic, untrusted

A pure function in `connectors/domain/trailers.ts` (one for both platforms): from each commit message, the lines of the final paragraph that match `Token: value` (token letters and hyphens), plus lines starting with a known signature phrase ("Generated with", "Authored by an agent"); each line cut at 200 characters, 50 lines per PR, de-duplicated. A hostile message cannot make this slow (linear scans, no backtracking pattern built from input), is never logged, and is shown only as plain text. Detectors match it with `containsAny` against literal strings in the criterion (`Co-Authored-By: Claude`).

### D7. The neutral model changes are additive and optional

`assignees` and `commitTrailers` are optional; absent means "the platform cannot say" and is `unknown` downstream, so existing connectors, mocks and stored rows stay valid. The connector contract goes from 4.1.0 to 4.2.0 (MINOR). A one-time re-read of open PRs (a sync cursor named `provenance`, as `store-failures` was for #592) fills the new columns without waiting for each PR to change.

### D8. The queue and Focus read the facts, and the bridge is retired for them (Phase 5, blocked)

After F17 T015 and T016 merge: `ranking`'s cache adapter stops producing `author.*` and `risk` from the non-person guess and reads the engine's facts; the fixture bridge stops providing `author.*`, `risk.*` (they are now `facts`'). The Author column renders `author.type`, `author.agentName` and "for <name>" (a directory person's name when linked); the unowned badge is the existing "Unowned agent PRs" view's criterion; the risk tag shows `risk.tier` with `risk.ruleMatched` and, in the Why popover, `risk.matchedPath`. Pack version 3 sets `then.type: 'bot'` on `agent.dependabot` and `agent.renovate` (question 1) and adds the pack's missing agent names if any. These are the only edits to `packs/builtin.json`. **None of D8 starts before both F17 tasks are merged**; the tasks say "blocked until".

### D9. Hostile and unknown input

Branch names, labels, trailer lines and display names are data: matched by `eq`, `in`, `containsAny`, `glob`; never compiled into a pattern, never interpolated into a criterion, truncated at 280 characters in any message, and rendered as text. A source not fully synced, a commits read that failed or was skipped for budget, or a detector that needs a missing fact gives `unknown` for the dependent fact only; the queue says what is not known (F02 D5a), the Unowned view's hint counts the PRs left out.

## Dependencies on other sections

| # | Needs | From | Status | What this plan does |
|---|---|---|---|---|
| DEP-1 | The engine, catalogue, explainer, floors, `agent-detector` and `risk-tier` kinds | F17 | built | uses; two additive changes (D2, catalogue, schema) |
| DEP-2 | The neutral PR model and both connectors | F01 | built | additive fields (D7) |
| DEP-3 | The cache, sync's detail refresh and migration runner | F01 | built | two columns, a one-time re-read |
| DEP-4 | The file and content facts, the ownership matcher | `facts` (F03, F17) | built | registers beside them |
| DEP-5 | The directory's linked people | F01 | built | "for <name>" resolves through it |
| DEP-6 | **The queue's bridge, views and pack** | F17 **T015, T016** (another agent) | **in progress** | Phase 5 waits; Phases 1 to 4 do not touch these files |
| DEP-7 | The Why popover and the Author column of the queue | F02, F03 | built; F17 T015 reshapes the views | Phase 5 |
| DEP-8 | Assign owner and the Approve block | F05 `actions` (#51, M2) | not built | out of this plan; the facts it needs are produced here |

## Phases and order

**Phase 1, Foundation** (T001 to T005): the edge and engine changes. T001, T002 and T003 in parallel; T004 and T005 after T001.
**Phase 2, Detection (#49)** (T006 to T010): `facts.pr`, the pure resolution, `facts.provenance`, the per-rule proofs on both platforms, hostile and override tests, the benchmark. Needs Phase 1.
**Phase 3, Risk (#50)** (T011 to T013): the pure resolution, `facts.risk`, the proofs. Needs T002 and T006; independent of T007 to T010.
**Checkpoint**: the facts answer on both mock platforms; nothing visible changes in the app yet; the PO reviews the PR set. **Phase 4 does not begin until F17 T015 and T016 are merged.**
**Phase 4, Queue side (#49, #50; blocked)** (T014 to T018): retire the bridge for these facts, pack version 3, the Author column, badge, risk tag and provenance section, the e2e proofs and screenshots.
**Phase 5, Polish** (T019 to T021): docs, the live-check item, the visuals retake, and the closing analysis.

```text
T001 ─┬─ T004 ─┐
      └─ T005 ─┤
T002 ──────────┼─ T006 ─ T007 ─ T008 ─ T009 ─ T010
T003 ──────────┘      └─ T011 ─ T012 ─ T013
                  (F17 T015, T016 merged) ─ T014 ─ T015 ─ T016 ─ T017 ─ T018
```

## Proof for every AC

| AC | Proof | Task |
|---|---|---|
| AC-F04-1.1 | integration test over both mock platforms: one PR per detection rule (bot author, trailer, branch prefix, label) and one human PR; each flagged with the right agent name and rule; `@AC-F04-1.1` | T008 |
| AC-F04-1.2 | Playwright at 390, 768, 1440: the Author column shows the agent and "for <name>"; screenshot | T017 |
| AC-F04-2.1 | Playwright: the badge and the Unowned view list the unowned PR and not the owned one; the unknown-owner PR is counted in the hint; axe | T017 |
| AC-F04-3.1 | integration test: overlapping rules, the highest matching tier sets the tier (a low rule listed first does not lower it), `risk.matchedPath` is a matching changed path; per-scope override; the conservative unknown; `@AC-F04-3.1` | T013 |
| SC-F04-1 | pilot measure (not built); the view lists them | n/a |
| AC-F04-2.2, 2.3 | #51, M2, not planned here | n/a |
| AC-F04-2.4, 3.2 | not scheduled (question 3) | n/a |

Non-AC proofs: the trailer extractor over tables of hostile and valid messages (T001); the strata change (T002); the migration and the one-time re-read (T003); a test over the mock request logs that no write happens (FR-011) (T010); the benchmark (T010); `npm run ci` green on every PR.

## Risks

- **A platform cannot supply trailers** (Azure DevOps truncation, rate reserve): the trailer evidence is `unknown`; branch, label and author rules still work. Mitigation: the live-check item (T019).
- **Engine change collides with F17 work**: the stratum change is additive and tiny; announced on its PR; T002 touches no ranking file.
- **Two owners of one fact**: the bridge and `facts.*` both fill `author.*` and `risk.*`. Mitigation: the bridge stays dev and e2e only until Phase 4; a registration test fails if two providers own one fact (the engine already throws).
- **Dependency bots swamp Unowned**: question 1; the default is `bot`.
- **A wrong "human"**: guarded by requiring every detector to be evaluable before `human`.

## Complexity Tracking

No constitution violation. The one deliberate addition to a shared contract is the provider stratum (D2); the alternative, a second provider that re-runs the first's logic, would duplicate the account-kind and trailer reads and could disagree with it.
