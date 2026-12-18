# Implementation Plan: F05 Merge readiness and PR actions (M1: readiness and Open in source)

**Branch**: `f05-spec` | **Date**: 2026-12-17 | **Spec**: [spec.md](spec.md) | **Epic**: [#6](https://github.com/wdonaldson/side-car/issues/6)

**Input**: [spec.md](spec.md), the F00 foundation, F01, F02, F17 and F18 as built on `main` (F17's queue bridge as in open PR #673), [ADR-0012](../../docs/adr/0012-api-and-click-only-write-path.md), [ADR-0014](../../docs/adr/0014-criteria-engine.md), [ADR-0007](../../docs/adr/0007-sections-and-dependency-rule.md), [ADR-0013](../../docs/adr/0013-extension-registry-and-versioning.md), the research note [feature-integration](../000-architecture-foundation/research/feature-integration.md), the prototype [review-queue.html](../../docs/learn/review-queue.html) (`readinessHTML`, `renderQueueActions`), [specs/003-focus/plan.md](../003-focus/plan.md), [skills/prdash-connectors](../../skills/prdash-connectors/SKILL.md), [skills/prdash-ui](../../skills/prdash-ui/SKILL.md)

**Status**: Draft for the PO's plan gate. The scope is the read-only v0.1 part, #52 and #53. No code is built until the owner approves this plan; tasks are not yet sub-issues. Owner questions are D1 to D7 in [spec.md](spec.md#open-questions-new-none-changes-an-ac-id-or-wording-defaults-apply-until-the-owner-answers); design decisions in this plan are P1 to P10.

## Summary

M1 of F05 makes the question "can this PR merge, and what blocks it?" answerable in the action column and consistent everywhere:

1. **One readiness function** in `facts` (`readinessOf`, pure, test-first) over the cached PR detail, returning an ordered checklist with a three-valued state per line. Not known stays not known (P3).
2. **A fact provider** (`facts.readiness`) that fills `readiness.*` and the platform facts the checklist needs (`checks.*`, `approvals.*`, `workItem.linked`) for the criteria engine, so the queue's views, Focus's "ready to merge" and the column read the same answer (P1, P2).
3. **Connector gaps closed**, because the checklist can only match the platform's merge box if the connectors say what the box says: the approvals requirement as a number, which rules could not be read, stale-approval and thread-resolution settings, required reviewers, and (if a spike confirms it) GitHub's own per-check "is required" flag (P5).
4. **The queue uses it**: the row's `checks`, `approvals`, `openThreads` and `conflict` come from `readinessOf`, `QueueItem` gains `readiness`, and `checks` gains `unknown` (P6).
5. **The action column**: Open in source, the action buttons disabled with their reason, the AI state and placeholder, "Merge readiness" and "Ranking and provenance" as collapsed sections, rendered from the server's result (P7).
6. **Open in source everywhere**: one component (it exists) and one URL builder (there are two today), a surface check, and proofs for the surfaces that exist (P8).

What exists: see the spec's "Built already". What does not: the readiness function and provider, the neutral model's three additions and the connectors filling them, `QueueItem.readiness`, the web checklist, the column's disabled controls, one PR-URL builder, the readiness fixture scenario, and every proof tagged `@AC-F05-*`.

## Technical Context

**Language/Version**: TypeScript 5.x strict on Node.js 22; the existing npm workspace.

**Primary Dependencies**: none new.

**Storage**: none. No table, no migration, no setting (the queue's "Show draft PRs" is F02's and is read through the resolver where it is needed; readiness itself has no setting).

**Testing**: Vitest per section, test-first for `readinessOf` (a table of cases per platform, [P3](#p3-the-rules-and-the-case-table)); connector contract tests over both mocks for the new reads; integration over the real cache queue and the real criteria engine for the one-answer proof; Playwright against the mocks at 390, 768 and 1440 with `@AC-F05-x.y` tags; Storybook stories for each state of the checklist and the column; a request-log test for FR-014.

**Target Platform**: as F00. Linux (CI) and macOS built; Windows later.

**Performance Goals**: readiness for 500 PRs inside the queue's existing kept answer: computed once per changed cached PR, not per read; the 500-PR test (`server/test/queue-500.test.ts`) stays within its budgets (FR-019).

**Constraints**: no write port anywhere in M1; PR text only as text; no credential; every size from the shared primitives and tokens; the web checklist imports only `@prdash/shared` and `ui`; no section other than `facts`, `connectors`, `ranking`, the web halves named in P7 and the shell composition root is changed.

**Scale/Scope**: hundreds of cached PRs, a dozen lines each.

## Constitution Check

See the [spec's table](spec.md#constitution-check-mandatory). The load-bearing rules are IV (P9: no write path, a request-log proof), VI (both platforms, the case table in P3), VII (P1, P2: readiness as a fact provider), the project rule that unknown stays unknown (P3), and I and II (Approve is disabled, not computed; no AI fact in readiness). No violation. [Complexity Tracking](#complexity-tracking) lists the two places where M1 carries scaffolding.

## Project Structure

### Documentation (this feature)

```text
specs/005-merge-readiness-and-pr-actions/
  github/       snapshot of the epic and its sub-issues (never edited by hand)
  spec.md       ACs with the epic's IDs, FRs, platform notes, backlog, questions D1 to D7
  plan.md       this file
  data-model.md the neutral model's additions, the Readiness value, the facts filled
  tasks.md      M1 tasks, the gaps as tasks, the M2 tasks listed and not scheduled
```

### Source code

```text
packages/contracts/src/                          PullRequestDetail.mergeRules, PolicyRequirement fields    [T002]
server/src/sections/connectors/
  domain/model.ts                                the schema for the additions                              [T002]
  adapters/github/pull-request.ts                reads strict, dismiss-stale, code owner, mergeRules        [T003, T004]
  adapters/ado/pull-request.ts                   reads minimumApproverCount, creatorVoteCounts,
                                                 resetOnSourcePush, required reviewers, mergeRules          [T005]
  domain/web-url.ts (new)                        the one PR-URL builder                                     [T016]
server/src/sections/facts/
  domain/readiness.ts (new)                      readinessOf, pure                                          [T006]
  app/readiness-provider.ts (new)                the fact provider over PrCache                             [T007]
  index.ts                                       exports readinessOf, the provider, the Readiness type
server/src/sections/ranking/
  adapters/cache-queue.ts                        derives checks, approvals, openThreads, conflict, and
                                                 readiness from readinessOf; one URL builder                [T008]
  adapters/queue-facts.ts                        retires readiness.conflict, checks.required, readiness.ready [T007]
packages/shared/src/api.ts                       QueueItem.readiness, checks 'unknown'                      [T008]
web/src/sections/facts/ReadinessChecklist.tsx (new)   the checklist, from item.readiness                   [T009]
web/src/sections/actions/ActionColumn.tsx (new)       the buttons, disabled with reasons                   [T010]
web/src/sections/ranking/QueueDetail.tsx         mounts both; drops its own readiness derivation           [T011]
web/src/main.tsx                                 passes the column to the queue (the slot)                  [T011]
mocks/scenarios/readiness.json (new)             the cases                                                  [T001]
e2e/facts, e2e/ranking                           the proofs
```

## Design decisions

### P1. One function, three consumers

`readinessOf(detail, context): Readiness` is pure, in `facts/domain`. The queue's per-PR derivation calls it once and keeps the result with the rest of the kept answer; the fact provider calls it for the snapshot; the web renders its output. There is no second implementation: `ranking`'s `checksOf` and `approvalsOf`, the web's `detailModel.readiness` and the F17 bridge's `ready` expression are removed or reduced to reading the result. A test proves that for every fixture PR the row's fields, the column's lines, the facts and the "Ready to merge" view membership agree (AC-F05-1.1's "one answer" scenario; SC-002).

*Rejected*: computing in the browser from the row (what F02 did first): the row cannot carry required-versus-optional, the requirement's source or the unknown causes, and Focus and the Approve gate would need a third copy.

### P2. Where it lives, and the provider

`facts` owns readiness (architecture, stratum 2; the catalogue's `readiness.*` ids are `section: 'facts'`). The provider follows `createFileFactProvider`: it reads `PrCache.get`, runs `readinessOf` and fills the snapshot map; a PR the cache does not hold gives no readiness, so every id reads `unknown` (never "not ready"). The catalogue assigns `checks.*`, `approvals.*` and `workItem.linked` to `sync`, and sync has no provider yet. Until it has one, the readiness provider fills those ids too, declared as scaffolding with an owner (`sync`), the same device as F17's bridge; when sync ships a platform-fact provider the ids move to it and the readiness function keeps reading the cached detail either way. A test fails if two registered providers claim one id.

*Rejected*: putting the platform facts in `ranking`'s bridge: the bridge is itself scaffolding to retire.

### P3. The rules and the case table

A line is `met`, `not-met`, `waiting` or `unknown`. The section is `ready` when every gating line is `met` and the PR is not a draft; `not-ready` when any gating line is `not-met` or `waiting`, or the PR is a draft; otherwise `unknown`. A known unmet line wins over an unknown one (a conflict makes a PR not ready even if the approvals requirement is not known). Gating lines are platform requirements only (D1).

| # | Case | Expected lines | Section |
|---|---|---|---|
| 1 | GitHub, protection read, 2 required checks green, 1 of 1 approvals, no threads | all met | ready |
| 2 | GitHub, a required check failing | checks not met | not ready |
| 3 | GitHub, a required check has not reported | checks waiting | not ready |
| 4 | GitHub, only an optional check failing, rest met | checks met, optional listed apart | ready |
| 5 | GitHub, protection hidden from the token, a ruleset answers | rules partial: a line the visible rules leave met is unknown (a hidden rule may ask for more); an unmet line stands | unknown, or not ready |
| 6 | GitHub, protection hidden, no ruleset, GitHub does not say the PR is clean | checks and approvals unknown (`rules-unreadable`) | unknown |
| 6b | The same, and GitHub's own merge state says clean (every requirement met) | the rules read as `read` from the flags and the merge state; settings no source gave stay not known | ready |
| 7 | GitHub, rules read, nothing required, no other problem | checks "none required" met, approvals met | ready |
| 8 | Conflict | conflicts not met | not ready |
| 9 | Mergeability not computed yet | conflicts unknown (`not-computed`) | unknown |
| 10 | Draft | draft line not met | not ready |
| 11 | Standing change request | approvals not met | not ready |
| 12 | Approval on an older commit, dismiss-stale on / off / not known | not counted / counted / approvals unknown | by lines |
| 13 | ADO, minimum 2 reviewers, 1 approval | approvals not met | not ready |
| 14 | ADO, required reviewer on a path not approved | approvals not met, the reviewer named | not ready |
| 15 | ADO, non-blocking build policy failing | checks met, the build under optional | ready |
| 16 | ADO, blocking work-item policy, none linked | work item not met, `gates` true | not ready |
| 17 | ADO, comment policy on, active threads | threads not met, `gates` true | not ready |
| 18 | ADO, no comment policy, active threads | threads shown, "does not block", `gates` false | by other lines |
| 19 | ADO, policy evaluations unreadable | checks, approvals unknown | unknown |
| 20 | Agent PR with no accountable human | owner not met, `gates` false | unchanged |
| 21 | Required check skipped or neutral | met | by lines |
| 22 | A newer run of a check's name supersedes an older run | the newer counts | by lines |
| 23 | GitHub, more checks on the head commit than the connector reads (it stops after five pages) | checks unknown (`checks-truncated`, "not all checks were read"), the unflagged checks' required status unknown; a failing or running required check it did see still stands | unknown, or not ready |
| 24 | GitHub, the branch must be up to date (strict required checks) and is behind its base (`mergeStateStatus` BEHIND) | upToDate not met ("the branch must be up to date and is behind its base"); when it is not behind and GitHub says clean, met; when GitHub says BLOCKED for another reason it does not say, unknown. BEHIND also says the branch must be up to date when the protection is hidden. Behind with no such rule: GitHub says clean, no line | not ready |

The table is the test-first suite and also the e2e fixture list (T001).

### P4. Required versus optional checks

A check is required when the platform says so for this PR: GitHub, named by a branch protection or ruleset required-status-checks rule (or, if the spike confirms it, flagged required for this PR by GraphQL); Azure DevOps, a blocking build policy's evaluation (`isBlocking`). Everything else is optional and listed apart. When the rules are `read` and no check is required, the line is met ("none required"). When the rules are not known, no check is called required, and the line is `unknown` while still listing the checks that exist. This replaces the queue's current rule (when nothing is marked required, judge all checks), which turns a missing admin right into a false verdict (D2).

### P5. What the connectors read today, and the gaps

Read today (F01), both platforms, into the cached `PullRequestDetail`: checks and statuses with a `required` flag; policies; votes with `stale`; reviewers with `required`; threads with `resolved`; `mergeable`; linked work items or closing issues. GitHub reads branch protection (admin only) and rulesets, and uses them to flag required checks and to build `Required status checks`, `N approving reviews` and `Conversations resolved` policies. Azure DevOps reads every enabled policy evaluation (build, minimum reviewers, required reviewers, comment requirements, work items) with `isBlocking` and a status.

| # | Gap | Effect on the checklist | Task |
|---|---|---|---|
| G1 | The approvals requirement is only in a policy's display name ("2 approving reviews"); there is no number. `ranking` therefore sets `approvals.need` to `unknown` for every PR | Approvals can never be met or unmet | T002, T003, T005 |
| G2 | A rules read that fails (403 for a non-admin on classic protection, a policy evaluation read that fails) falls back to "nothing required", the same as a repository with no rules | "none required" is indistinguishable from "not known"; a hidden rule looks like a green PR | T002 to T005 |
| G3 | GitHub: the token-independent way to know what is required is the per-check flag and the review decision in GraphQL (`isRequired` on a check, `reviewDecision`, `mergeStateStatus`); the connector infers from admin-only protection | The largest "not known" on GitHub | T004 (spike, D5) |
| G4 | The queue judges all checks when none is flagged required | Wrong when nothing is required | T006, T008 |
| G5 | `openThreads` counts GitHub issue comments (kind `issue`, never resolvable) as unresolved | Inflated count on GitHub | T006, T008 |
| G6 | Approvals on an older commit are always dropped (`stale`), but GitHub keeps them unless "dismiss stale approvals" is on; Azure DevOps keeps them unless "reset votes on push" is on | Approvals count differs from the merge box | T002, T003, T005, T006 |
| G7 | GitHub code-owner review required and Azure DevOps required reviewers (identity) are read as flags only; no per-PR evaluation | Approvals line cannot name who is missing | T005 (Azure DevOps names), code owners shown "required, not evaluated" (D-note below) |
| G8 | "Branch must be up to date" (GitHub strict) is not read | A PR the box calls blocked shows ready | T003 |
| G9 | The fixture scenario has no GitHub branch protection or rulesets, so none of this is provable | No proof | T001 |
| G10 | Auto-merge and auto-complete state is not read (`readiness.autoMergeOn`) | None in M1 (M2, Focus pills) | M2 list |

Code-owner review (G7, GitHub): evaluating it needs the repository's ownership rules cached by sync (F03 DEP-2), which is not built. M1 shows the line "code owner review required" as `unknown` with `not-provided`, never as met; it is closed when F03's ownership read lands.

### P6. The queue uses the function

`createCacheQueuePort` calls `readinessOf` inside its kept per-PR answer (so the cost is paid once per changed PR) and sets `checks`, `approvals`, `openThreads`, `conflict` and the new `readiness` from it. `QueueItem.checks` gains `unknown`. Three consequences, all tested:

1. **"Ready to merge" changes for repositories with no required checks**: today a PR with no checks reports `none` and is never ready; after M1 it is ready when nothing else is against it, as the platform's box says. The F02 views parity suite is updated in the same task and the change is noted in the spec's edge cases.
2. **Unknown leaves a view**: the queue's rule (an unknown fact is never guessed in) applies to `readiness.ready`; views and the scorer already handle `unknown` for other facts; `checks: 'unknown'` is added to their tri-state helper.
3. **The row and the column cannot disagree**, because both are the same object.

The F17 bridge (`queue-facts.ts`, open PR #673) retires `readiness.conflict`, `checks.required` and `readiness.ready` when the provider registers; the work waits for #673 to merge (T007).

### P7. The action column

The queue's right column is already `QueueDetail`. F02 plan D7 says the actions slot is added above the details and the details stay. M1 does that:

- **Checklist**: `ReadinessChecklist` in `web/src/sections/facts` (a `ranking` and, later, a `review` dependency; both already depend on `facts`), rendering `item.readiness` in a collapsed section whose summary is one word. Required checks and optional checks are two groups; an unknown line shows its cause words; lines wrap at 390.
- **Actions**: `ActionColumn` in `web/src/sections/actions` (tier 6; M2 fills it in place), passed to the queue through a slot at the composition root, because `ranking` may not import `actions`. In M1 it renders Review, Approve, Request changes, Merge when ready, Snooze and Reassign or Assign owner, all disabled with "arrives with reviewing (v0.2)", the shell's pattern (visible, aria-described reason, tooltip and touch popover, the key listed disabled in the footer and sheet). It holds no handler that sends anything.
- **AI**: the one explicit AI state sentence (existing `aiSentence`) and a labelled "AI summary arrives with auto-review" placeholder; never "clean".
- **Order and collapse**: as the prototype: header (with Open in source), buttons, AI, "Merge readiness" and "Ranking and provenance" collapsed.

### P8. Open in source: one builder, one component, a surface check

Today two builders exist (`ranking`'s `prUrl` and `sync`'s `webUrlOf`) and differ in how they treat the source address; the web's `safeHref` accepts only `https`, which hides the link for the mock servers and any plain-http self-hosted address. M1 moves the builder to one function in `connectors` (a platform fact: where its PR pages live), exported through `index.ts`, used by `ranking` and `sync`, tested for both platforms with self-hosted and encoded names; the web link accepts http and https with a host. `OpenInPlatform` (F18) stays the one component. A check (`scripts/check-open-in.ts`, run in `check:docs`' neighbour, `npm run ci`) lists the PR surfaces from a small registry and fails if a registered screen's source does not render `OpenInPlatform` or the registered compact link; screens that do not exist yet (review header, review box, Focus cards) are registered as pending with the task that owns them. M1 proves the queue row and the column header (AC-F05-3.1 in part, D4).

### P9. No write path in M1

`facts` and `ranking` hold no write port (the capability rule already confines it to `actions`); `ActionColumn` imports none. FR-014's test drives the queue over both mocks and asserts the mocks' request logs contain only GET and read-only POST (search, GraphQL) requests. This is the M1 half of SC-F05-1.

### P10. Fixtures and mocks

A `readiness` scenario (T001) adds the P3 cases to both mocks: GitHub repositories with classic protection, rulesets only, protection hidden (`protectionHidden`), and no rules; PRs with required and optional checks in each state, approvals of different counts, an approval on an older commit with dismiss-stale on and off, a draft, a conflict, mergeability pending; Azure DevOps projects with minimum reviewers, a required reviewer with a path filter, blocking and non-blocking build policies, comment and work-item policies, and a fault that fails the evaluations read. Where a mock cannot express a case (GitHub's GraphQL `isRequired` flag, `mergeStateStatus`), the mock gains it first (the repo rule: new platform behaviour starts in the mock).

## Dependencies on other sections

| # | Needs | From | State | How M1 handles it |
|---|---|---|---|---|
| DEP-1 | `queue-facts.ts` bridge and the views as criteria | F17 T015, PR #673 | open | T007 waits for it; the readiness function and connectors do not |
| DEP-2 | `author.accountableHuman` | F04 (specs/004, another agent) | specified | the owner line reads `unknown` (`owner-not-known`) until it exists; the context argument takes the fact when it does |
| DEP-3 | Ownership rules cached for code-owner review | F03 DEP-2, F01 | not built | the line is shown `unknown`, see P5 |
| DEP-4 | The Focus service reading readiness | F03 T009 (PR #680 open), Your PRs (T028) | in progress | Focus reads the facts; no Focus code changes here |
| DEP-5 | Empty and no-data states | F18 US8, #679 | planned | the checklist's own "not known" is built here; generic empty and offline states are F18's |
| DEP-6 | The viewed-file count and the approval policy | F06, `review` | not built | M2; M1 disables Approve with one reason (D3) |

## Phases and order

1. **Foundation** (T001 to T008): fixtures, the neutral model, the connector reads (GitHub and Azure DevOps in parallel), the spike, `readinessOf`, the provider, the queue.
2. **US1 web** (T009, T011) after T008; **US2 presentation** (T010) in parallel with T009.
3. **US3** (T016 to T018) is independent of US1 and can start with T001: the builder, the surface check, the proofs.
4. **Proofs, visuals, docs, converge** (T012 to T015, T019, T020) last.

## Proof for every AC

`ac-proof.json` for this feature is added by T012 when the tests exist (`check:ac` fails a declaration that points at nothing). Playwright at 390, 768 and 1440 unless another kind is named.

| AC | Proof | Where |
|---|---|---|
| 1.1 | unit (the P3 table, both platforms), integration (the connectors over the readiness scenario give the platform mock's own merge state; the row, column, facts and view agree) and e2e (the checklist for each fixture PR at three widths) | `facts/test/readiness.test.ts`; `server/test/readiness-parity.test.ts`; `e2e/facts/readiness.spec.ts` |
| 2.1, 2.2 | M2: unit (the approval policy's table) and e2e; in M1 e2e proves the disabled-with-reason presentation of all six controls and no request | `review/test/approval-policy.test.ts` (M2); `e2e/ranking/action-column.spec.ts` |
| 2.3 to 2.6 | M2 (confirm, auto-merge, stale approval, platform response) | M2 plan |
| 3.1 | e2e (the queue row ↗ and the column header link: URL per platform, new tab, the app tab does not move, at three widths), unit (the builder over both platforms, self-hosted and encoded names) and a check (the surface registry); review header, review box and Focus cards: carried by F06 and F03 | `e2e/ranking/open-in.spec.ts`; `connectors/test/web-url.test.ts`; `scripts/check-open-in.ts` |
| SC-F05-1 | integration (the mocks' request logs hold no write from M1 flows); the audited-action-id half is M2 | `server/test/readiness-no-write.test.ts` |
| SC-001 | integration (every P3 case equals the mock's own merge state) | `server/test/readiness-parity.test.ts` |
| SC-002 | integration (the view's count equals the "ready" columns, drafts shown and hidden) | `server/test/readiness-parity.test.ts` |
| SC-003 | e2e (a not-ready PR: the first blocker is in the section's summary, the full list one click away) | `e2e/facts/readiness.spec.ts` |
| FR-019 | the existing 500-PR test over the real cache with readiness on | `server/test/queue-500.test.ts` |

## Risks

| Risk | Mitigation |
|---|---|
| The checklist cannot match the merge box where GitHub hides the rules | say "not known" with the cause (D2), and close the gap with GraphQL per-check flags if the spike confirms it (D5); never fall back to judging all checks |
| "Ready to merge" membership changes for repositories without CI | stated in P6; the F02 parity suite and the spec's edge case are updated in the same task; the PO sees it in the PR |
| The F17 bridge is mid-flight (#673) | the function and connector work are independent; only T007 waits; a parity test keeps membership fixed while the bridge shrinks |
| The neutral model change touches both connectors and every fixture | all three fields are optional and additive; the contract baseline is refreshed; versions are not bumped before v0.1 |
| The mock cannot express a case | the mock gains it first, with its own test (P10) |
| Readiness is wrong in a way users trust | every case is a table row proved against the mock's own merge state, and unknown is never converted to met |
| A disabled control is read as broken | the reason is on the control, in the accessible description, and in the footer; the wording is one place (D3) |
| Hostile check or policy names | rendered as text, truncated, never logged, never in a URL |

## Complexity Tracking

| Item | Why | Simpler alternative rejected because |
|---|---|---|
| The readiness provider fills `sync`-owned platform facts (P2) | sync has no provider yet and the checklist, the views and Focus need the same values now | waiting for sync leaves three copies; filling them in the bridge adds to scaffolding already due to retire |
| `ActionColumn` in `actions` mounted through a slot (P7) | `ranking` may not import `actions`, and M2 fills the same component, so nothing moves later | rendering disabled buttons in `QueueDetail` and re-homing them in M2 is two changes to one screen |
