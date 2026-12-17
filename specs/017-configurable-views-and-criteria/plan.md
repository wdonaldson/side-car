# Implementation Plan: F17 Configurable views and criteria

**Branch**: `f17-criteria` | **Date**: 2026-12-17 | **Spec**: [spec.md](spec.md) | **Epic**: [#118](https://github.com/wdonaldson/side-car/issues/118)

**Input**: [spec.md](spec.md), the F00 foundation and F01 and F02 as built on `main`, [ADR-0014](../../docs/adr/0014-criteria-engine.md), [ADR-0006](../../docs/adr/0006-settings-scope-cascade.md), [ADR-0010](../../docs/adr/0010-storage-ports-ids-and-migrations.md), [ADR-0023](../../docs/adr/0023-ui-primitives-section.md), the research note [feature-integration §5](../000-architecture-foundation/research/feature-integration.md), [skills/prdash-security](../../skills/prdash-security/SKILL.md)

**Status**: proposed for the owner's review. Nothing here is a sub-issue yet.

## Summary

F17 fills the `criteria` section (tier 1) and its web half, and moves the product's grouping rules out of code:

1. **Engine (server)**: a fact catalogue, twelve operators, a compiler that evaluates in three-valued logic stratum by stratum, an explainer, the safety floors, and a provider registry. Pure; reads settings only through the resolver.
2. **Storage of rules**: criteria are one settings collection (`criteria`, `merge-by-id`), resolved through the scope cascade; versions and history are two small tables; every change is an Activity entry and one change event.
3. **Consumers, in this feature**: the Full queue's 14 views become the built-in `view` criteria, evaluated by the engine (the first consumer and the proof the data model is enough). Urgency, auto-review, risk tier and bulk are data too, proven at the engine seam; F03, F08, F10 and F15 route their own code through it.
4. **Content check**: the `content` and `file` fact families, deterministic, in the `facts` section, so the fast path and the bulk floor have something real to read.
5. **Web**: Settings → Views and criteria (list, editor, preview, history, overrides, copy, pack dialog), the card's reason popover, the view header's criteria link and version.

What exists: the criterion schema and validator, the pack validator and `packs/builtin.json`, the contracts (`FactProvider`, `CriteriaOperator`, `CriteriaEngine`, `Trace`) and their kit, settings with `merge-by-id`, the scope tree, the change-event log and live channel, the Activity `criteria` entry, the fixture queue and the views in `ranking/domain/views.ts`. What does not: the catalogue, operators, compiler, evaluator, explainer, floors, versions, API, panel, and the `facts` section.

## Technical Context

**Language/Version**: TypeScript 5.x strict on Node.js 22; the existing npm workspace.

**Primary Dependencies**: none new. The `glob` operator uses the section's own matcher (`domain/glob.ts`, a dynamic program: work is pattern length times text length), because a library's glob-to-regex translation backtracked for minutes on a hostile pattern in a trial. No regular expressions and no scripting in criteria, by design.

**Storage**: SQLite through the storage ports. Two tables in one migration owned by `criteria` (`criterion_version`, `criterion_seen`), behind a new `CriteriaHistoryStore` contract; the criteria themselves live in `setting_override`. See [data-model.md](data-model.md).

**Testing**: Vitest per section, test-first for the pure logic (a table per operator, property tests for the floors, `not(not c)` and widening, JSON fixtures for explanations, a hostile corpus); integration over the in-memory settings store with a scope tree; Playwright against the mocks at 390, 768 and 1440 with `@AC-F17-x.y` tags; Storybook stories for each state of each component; a benchmark script for AC-F17-5.3.

**Target Platform**: as F00. Linux (CI) and macOS built; Windows later.

**Performance Goals**: all criteria over 500 PRs in under 50 ms (AC-F17-5.3), snapshots preloaded; compile once per (id, version, scope); a fact to criteria index so a change event re-evaluates only the criteria that read the changed facts.

**Constraints**: criteria never post, approve or merge (no write port in the engine, a closed `then` per kind); no `ai.*` fact in a guarded kind; PR text only through literal `containsAny`; no credential in a criterion or a pack; floors are code, applied after the criterion; the web `criteria` section imports only `@prdash/shared` and `ui`.

**Scale/Scope**: tens of criteria (40 built in, 200 allowed per scope), hundreds of PRs.

## Constitution Check

See the [spec's table](spec.md#constitution-check-mandatory). The load-bearing rules are II and I (the floors, D4), IV (the no-write proof, T031), VII (the point of the feature) and IX (the benchmark and the tagged proofs). No violation; Complexity Tracking lists what is added beyond the plain reading of the epic.

## Project Structure

### Documentation (this feature)

```text
specs/017-configurable-views-and-criteria/
  github/        snapshot of epic #118 and its sub-issues (pulled, never edited by hand)
  spec.md        the epic's ACs, constitution check, platform notes, backlog, open questions
  plan.md        this file
  data-model.md  the criteria setting, the catalogue, criterion_version, criterion_seen, events, API shapes
  tasks.md       tasks mapped to the existing sub-issues, with the proposed new slice
```

### Source code

```text
packages/contracts/src/criteria.ts                       FactDefinition.deprecated (1.1.0)                          [T001]
packages/contracts/src/criteria-history-store.ts         the history port (new, 1.0.0)                              [T009]
packages/contracts/src/change-events.ts                  'criteria.changed' (a major version)                       [T010]
packages/shared/src/api.ts                               criteria routes, LIVE_KEY_CRITERIA, views list              [T011]
server/src/sections/criteria/                            tier 1
  domain/   catalogue.ts, operators.ts, compile.ts, evaluate.ts, strata.ts, explain.ts, floors.ts, engine.ts
            (schema.ts and pack.ts exist)
  app/      settings.ts (registerCriteriaSettings, resolveCriteria), service.ts (save, restore, copy, disable, delete, reset), pack.ts (M4)
  api/      handlers.ts
  bench/    the benchmark
  test/     unit, property, hostile corpus, store suite
server/src/sections/storage/                             the migration; adapters/sqlite-criteria-history-store.ts   [T009]
server/src/sections/facts/                               scaffold: file-kind.ts, content-check.ts, adapters/manifest-blobs.ts   [T012 to T014]
server/src/sections/ranking/                             adapters/queue-facts.ts (the bridge), domain/views.ts reads criteria   [T015]
server/src/registrations.ts, service-handlers.ts, bin/dev-sources.ts   providers registered; routes mounted
web/src/sections/criteria/                               CriteriaPanel, Editor, Preview, History, NewView, PackDialog, stories
web/src/sections/ranking/                                the views list from the API, the criteria link, the reason popover
e2e/criteria/  e2e/ranking/                              Playwright, tagged with AC ids, three viewports
mocks/github  mocks/ado                                  file-content routes and one scenario per content flag
packs/builtin.json                                       version 2: locked platform views, the fast-path rule
docs/criteria-facts.md                                   generated from the catalogue
```

`sections.json` has `criteria` with `dependsOn: ["settings", "storage"]` (storage joined with T009: the history tables are a migration and the store suite runs over the SQLite adapter; the section table in `docs/architecture.md` says so); the web half needs `ui` (the one-word change F01 made for `sync`), recorded in `sections.json` and the section table of `docs/architecture.md` by T019, with `npm run gen:depcruise`. `facts` is already declared (tier 4); T012 creates only its directories.

## Design decisions

### D1. The engine is a pure library with three seams

`criteria` imports `settings` and the contracts and nothing else. It gets facts through `FactProvider`s registered by the composition root (`server/src/registrations.ts`), reports changes through a recorder and an event writer passed in by the composition root, and reads the PRs to evaluate from a snapshot the caller builds. That keeps the tier rule (`criteria` below `facts`, `ranking`, `focus`) and makes the engine testable with nothing running.

### D2. The catalogue is one file, providers fill it

ADR-0014 says providers live in the owning sections; most owners (F04, F05, F08, F09) are unbuilt, and a pack can only be validated against a catalogue that already exists. So `catalogue.ts` defines every fact once, naming its owner section, and a provider declares the ids it fills; the contract kit checks each declaration against the catalogue entry and that nothing undeclared is provided. A fact with no provider is `unknown` and the editor says "not available yet". `npm run gen:facts` writes `docs/criteria-facts.md`, so the catalogue is documented by construction (the epic's "documented catalogue"). A fact is deprecated by marking it, never removed. (Question 2.)

### D3. Three-valued logic, strata, and the compile cache

`compile` turns the criterion and the resolved params for a scope into a closure; the cache key is (id, version, scope). `all`, `any` and `not` use `true | false | 'unknown'`; a criterion matches only on `true`. Facts defined by criteria (risk tier, fast path, agent detection) have strata 2 and 3; evaluation runs stratum by stratum and `validate` rejects a cycle with the path named. Property tests pin the algebra (`not(not c) = c`, an extra `all` condition never widens, unknown never matches).

### D4. Floors are code applied after the criterion

For a guarded kind the answer is `user(pr) AND floor(pr)`. The floors (T005) are listed in the research note's table; each produces a trace node, so "why was this PR left out of bulk" and "why is this PR in the fast path" come from the same explainer. The validator already refuses `ai.*` in the four quarantined kinds and any write key in a `then`; the floors are the second line for facts that are not `ai.*` but derive from AI state (open findings). The five-per-batch limit and the "every file viewed" gate stay in F08's and F05's action code: a floor that is a count of a batch cannot be a function of one PR.

### D5. Criteria are settings; versions are a table

`criteria` is one `merge-by-id` key whose default is the built-in pack. A save writes `setting_override` through `Settings.set` and a `criterion_version` row in one unit of work, so the two cannot disagree; restore is a save of an earlier value (a new latest version); reset removes the override and the built-in shows through. Below Global a scope may change only `enabled` and `params` in v0.1 (question 6), which is what AC-F17-1.2 needs ("the fast-path paths" is a param) and keeps a repo from redefining a view. Activity gets one `criteria` entry per change and the change log one `criteria.changed` event, which the service maps to the live key.

### D6. Views as data, with the queue's ids kept

`ranking/domain/views.ts` stops holding predicates: it evaluates the enabled `view` criteria through the engine over the queue port's records, and the count beside a view is the length of the rows the same evaluation returns (AC-F02-3.1 still holds by construction). The 14 short ids (`mine`, `fast`, `stale`, ...) stay as aliases of the criterion ids so every deep link and e2e keeps working; `QueueViewId` opens to a string because a custom view has an id the code did not know. The queue's own facts come from a bridge provider in `ranking` (T015) that maps a `QueueRecord` to catalogue facts; it is explicit scaffolding, owned by `ranking`, and is retired fact by fact as each owner (sync, `facts`, `directory`, `metrics`, `conversations`) ships a real provider. The built-in views are not touched in their behaviour except where question 1 says so.

### D7. What is stored about evaluation

v0.1 evaluates in memory on read and after a sync, and writes `criterion_seen` only when a criterion's last-matched time or version changes. `criteria_result` (ADR-0014, the architecture table) is not built until a worker-side consumer needs results without a snapshot; the plan amends the architecture row when that happens (T037). Question 3.

### D8. The content check lives in `facts`, deterministic and cautious

The flags are pure functions of changed paths and, for manifests, lockfiles and CI config only, of blob contents fetched through `getFileContent` by blob id once per head commit, cached, inside the sync budget. A failed or skipped fetch leaves the facts `unknown`, never `false`, so a PR is never called clean because a blob was missing. The section imports no `agent-runner` code (a test asserts it) and the flags are `content.*` facts with a code, a reason and the file, which the bulk floor and the fast path read. #153 creates the `facts` directories; F04 builds the snapshot builder on them.

### D9. The change reaches every reader through one event

Save, restore, import, reset and delete append `criteria.changed` in the same unit of work as the settings write. The service maps it to `LIVE_KEY_CRITERIA`; the queue, the panel and (when they exist) Focus and notifications refetch on it. Nothing restarts. The worker re-evaluates after a sync, and on this event for the criteria whose facts changed (the fact to criteria index of D3).

### D10. API, security and the panel

The routes are in [data-model.md](data-model.md); every write is behind the launch token like the rest of the API; none returns a credential, and the preview and explain routes are reads over the queue port. The preview takes a draft criterion, validates it as a save would, and never writes. The panel is a Settings panel registered through `settingsPanels`; it imports `@prdash/shared` and `ui` only, and the queue's reason popover and header link use the same shared client and the same `Trace` shape. Everything shown from a PR (titles, repos, values) is text, never markup.

### D11. Packs (M4)

Export is the criteria of the chosen scope with their versions in a `{packVersion, schemaVersion, facts, criteria}` file. Import is `validatePack` (F00) plus the catalogue, the floors and the strata, with each rejected criterion listed with its reasons, a duplicate id rejected, the rest added with one history row each (`action = import`) and one Activity entry for the import; a pack over the limits is refused whole.

## Phases and order

```text
prereqs (built): F00 schema, validator, packs/builtin.json, settings merge-by-id, change events and live channel, Activity `criteria` entry, fixture queue
Phase 2  Foundational    T001-T011  catalogue, operators, compiler, explainer, floors, engine, benchmark, setting, history, service, API   (M1)
Phase 3  Content check   T012-T014  facts scaffold and file kinds, manifest blobs, the flags and the content facts                         (M1)
Phase 4  US1 rules       T015-T023  views as data, pack v2, urgency and auto-review proof, the queue live, panel, editor, history, overrides, e2e   (M1, then M2)
Phase 5  US2 why         T024-T027  explain and preview routes, the card's reason, the live preview, e2e                                       (M1, M2)
Phase 6  US3 new views   T028-T029  copy, Custom group, turn off and delete, e2e                                                                (M2)
Phase 7  US4 floors      T030-T032  the hostile corpus, the no-write proof, the bulk floor proof                                                (M1)
Phase 8  US5 packs       T033-T034  export and import, the dialog and its proof                                                                  (M4)
Phase 9  Polish          T035-T038  ac-proof.json, visuals, docs, converge
```

Smallest useful release inside F17 (the M1 spine): T001 to T014, T015 to T018, T024, T025 and T030 to T032. That is #119, #120 and #153: the queue's views are data, every PR can say why, and the floors are proven, with no editor yet. The editor (#121, M2) and the packs (#122, M4) build on it.

## Proof for every AC

`ac-proof.json` is added by T035, when the tests exist (`check:ac` fails a declaration that points at nothing). Planned proofs:

| AC | Proof | Where |
|---|---|---|
| 1.1 | integration (a save changes the view's rows and count in the same process with no restart; an Activity entry and one event) and e2e (the queue follows the live channel at three widths); Focus filters and notifications are F03's and F15's proofs of the same event (question 4) | `server/test/criteria-api.test.ts`; `e2e/criteria/rules.spec.ts`; `e2e/ranking/views-criteria.spec.ts` |
| 1.2 | integration (a repo override of the fast-path paths applies to that repo's PRs only; below Global only `enabled` and `params` change) and e2e (the override and its count in the panel) | `criteria/test/scope-override.test.ts`; `e2e/criteria/rules.spec.ts` |
| 1.3 | unit (restore writes a new latest version, earlier rows untouched) and e2e | `criteria/test/service.test.ts`; `e2e/criteria/rules.spec.ts` |
| 2.1 | unit (JSON explanation fixtures per kind, with unknown and floor nodes), integration (explain over both mocks' PRs) and e2e (the card's reason and the header link) | `criteria/test/explain.test.ts`; `server/test/criteria-explain.test.ts`; `e2e/criteria/why.spec.ts` |
| 2.2 | integration (the preview returns join and leave, writes nothing) and e2e (the editor shows it before saving) | `server/test/criteria-explain.test.ts`; `e2e/criteria/why.spec.ts` |
| 3.1 | e2e (copy, save, the Custom group with a count equal to its rows); Focus filter use is F03's proof (question 4) | `e2e/criteria/custom.spec.ts` |
| 3.2 | unit (delete keeps history) and e2e (off and deleted views leave the queue, history readable) | `criteria/test/service.test.ts`; `e2e/criteria/custom.spec.ts` |
| 4.1 | unit (the hostile corpus: `ai.*` in each guarded kind, rejected with the floor named, on save and on import) and integration (the save route's answer) | `criteria/test/hostile.test.ts`; `server/test/criteria-api.test.ts` |
| 4.2 | integration (the mocks' request logs hold no write after save, restore, evaluate and preview) and e2e (the floors listed, locked) | `server/test/criteria-no-write.test.ts`; `e2e/criteria/floors.spec.ts` |
| 4.3 | integration (a pre-filter that matches everything still refuses a medium-risk and an agent-authored PR, with reasons) and unit (the floor, property test) | `server/test/criteria-bulk-floor.test.ts`; `criteria/test/floors.test.ts` |
| 5.1 | unit (round trip to the same views) and e2e (export, import on a clean data directory) | `criteria/test/pack.test.ts`; `e2e/criteria/pack.spec.ts` |
| 5.2 | unit (good, partial, hostile packs) and e2e (rejections listed, the rest added) | `criteria/test/pack.test.ts`; `e2e/criteria/pack.spec.ts` |
| 5.3 | check (`npm run bench:criteria`, 500 PRs by every built-in criterion) | `server/src/sections/criteria/bench`; declared in `ac-proof.json` |
| SC-F17-1 | e2e (edit the fast-path rule, no release, under five minutes of steps) | `e2e/criteria/rules.spec.ts` |
| SC-F17-2 | e2e (one click from a PR in a view to its explanation) | `e2e/criteria/why.spec.ts` |

## Risks

| Risk | Mitigation |
|---|---|
| 50 ms on a 2020-era laptop cannot be measured on CI | the benchmark runs 500 PRs by every built-in criterion, takes the median of 20 runs and fails above a ceiling of 12 ms (T007: the measured median is about 3 ms on a 2024 laptop after the glob fast shapes, so the ceiling has four times headroom and is a quarter of the 50 ms budget; a regression such as a recompile per PR moves the median by an order of magnitude); it runs in `npm run perf`; the closure compile and the fact to criteria index are where the time goes, and the benchmark prints both |
| The bridge provider in `ranking` outlives its welcome | it is declared scaffolding in D6 with an owner; each real provider that lands removes the bridge's fact and the parity test keeps membership fixed; the converge task (T038) lists what is left |
| The fast-path rule changes membership under users (question 1) | the parity test states the expected lists in the test, and the pack version bump is the one place the rule moves; the owner decides before T016 |
| A hand-written or imported criterion reads a fact removed later | facts are deprecated, never removed; a criterion that no longer validates is disabled and shown with reasons, never a crash |
| Content-check blob fetches cost API budget on large PRs | only manifest, lockfile and CI-config blobs, by blob id, once per head commit, cached, within the sync budget; a skip leaves the facts unknown, so a PR is never wrongly clean |
| The editor lets a person build something that matches nothing | the preview shows who would join and leave before saving, and the panel says "matches nothing for 30 days" from `criterion_seen` |
| Opening `QueueViewId` to a string loosens a typed API | the 14 ids stay as typed constants for the built-ins, the schema accepts a string matching the criterion id pattern, and the route answers 404 for an id that is not an enabled `view` criterion |
| `criteria.changed` is a union change, a major bump of the change-events contract | one task owns it (T010) and `contracts:update` names the version; other open branches that add kinds rebase on it |
| The scope of the epic is wide (engine, storage, consumers, a UI, packs) | [tasks.md](tasks.md) splits it into PR-sized tasks, and the M1 spine is a small subset |

## Complexity Tracking

| Item | Why | Simpler alternative rejected because |
|---|---|---|
| Central fact catalogue (D2) | packs and the editor need the vocabulary before the owners exist | per-provider definitions leave 43 facts invalid until four unbuilt features ship |
| Bridge provider in `ranking` (D6) | the queue's data today is a fixture, and the engine must prove it reproduces the views | waiting for F04 and F05 leaves the engine with no consumer to prove it against |
| `criterion_version` as a table (D5) | restore, who and when, and history that survives delete | storing versions as settings rows loses delete-proof history and the append-only rule |
| `criterion_seen` (D7) | the "matches nothing for 30 days" edge case needs a last-matched time | the full `criteria_result` table is more than any v0.1 consumer reads |
| Opening `QueueViewId` | custom views have ids the code does not know | keeping a closed union makes a custom view impossible |
