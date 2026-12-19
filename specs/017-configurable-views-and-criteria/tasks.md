---
description: "Tasks for F17 Configurable views and criteria"
---

# Tasks: F17 Configurable views and criteria

**Input**: [spec.md](spec.md), [plan.md](plan.md), [data-model.md](data-model.md)

**Epic**: [#118](https://github.com/wdonaldson/side-car/issues/118). **Synced 2026-12-17** (`/speckit-github-sync`): every task is a sub-issue of the epic and ends with its issue `(#N)`. The epic's earlier slice issues stay as the slices the tasks deliver: #119 (engine), #120 (built-in views as data), #121 (editor), #122 (rule packs) and #153 (content check); each task issue names its slice. The slice issues close when the owner decides their slice is done.

**Tests**: required. Pure logic is written test-first by section (a table per operator, property tests for the floors and for `not(not c)`), and every AC gets a tagged proof `@AC-F17-x.y` (Playwright against the mocks by default; `unit`, `integration` or `check` as declared in `ac-proof.json`, added by T035). Do not tag a test with an AC until the spec is merged (it is, with this PR).

**Prerequisites outside this feature** (built unless noted): the settings registry, resolver and `merge-by-id` collections (F00), the scope tree, the change-event log and live channel (F01), the Activity recorder and its `criteria` entry (F13), the F00 criterion schema, validator and pack validator, `packs/builtin.json`, the mock platforms and their request log, and the fixture queue (F02). F11's Settings screen and scope picker are needed for the scope-tree override count (T022). F03, F08, F10 and F15 are the consumers and are not blocked on this feature's UI.

## Format: `[ID] [P?] [Story] Description (ACs, issue)`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1 rules in Settings, US2 why it matched, US3 new views, US4 floors, US5 packs and scope; the content check (#153) and the foundation have none

---

## Phase 2: Foundational: the engine (blocks every story)

- [x] T001 [P] The fact catalogue in `server/src/sections/criteria/domain/catalogue.ts`: one `FactDefinition` for every fact the built-in pack reads (43) and the documented families (id, type, enum values, label, description, example, origin, stratum, owner section, viewer-relative, platforms), `FACT_CATALOG_VERSION`, an additive optional `deprecated` on `FactDefinition` (`CRITERIA_SCHEMA_VERSION` 1.1.0 in `packages/contracts/src/criteria.ts`), and `npm run gen:facts` writing `docs/criteria-facts.md` from it with a test that the file is current. Test first: every fact `packs/builtin.json` reads is defined, ids are unique, `enumValues` exist exactly for enums ([data-model.md](data-model.md) `Fact definition.enumValues` and `Fact definition.id`), a fact's stratum is above every fact a criteria-origin fact depends on. (AC-F17-2.1) (#462)

- [x] T002 [P] The operators in `server/src/sections/criteria/domain/operators.ts`: `eq`, `in`, `lt`, `lte`, `gt`, `gte`, `between`, `containsAny`, `containsAll`, `isEmpty`, `count`, `glob` (compiled once by the section's own linear-time matcher in `domain/glob.ts`: a library's glob-to-regex translation can backtrack for a very long time on a hostile pattern, and picomatch did in a trial) and the file quantifiers, each a `CriteriaOperator` with `appliesTo` and an explanation template. Test first with a table per operator over every fact type it accepts, including `unknown` in and a type mismatch refused by the validator. `containsAny` takes literal strings only, and `commits.trailers` is one text fact. (AC-F17-4.1) (#463)

- [x] T003 The compiler and evaluator in `server/src/sections/criteria/domain/compile.ts`, `evaluate.ts` and `strata.ts`: `compile(criterion, scope)` to a closure cached by (id, version, scope) with `{param}`, `{setting}` and `{duration}` values resolved, three-valued `all`, `any` and `not`, file quantifiers over `file-list` facts, the fact to criteria index (`factsUsed`), evaluation stratum by stratum, and a cycle between criteria-defined facts rejected with the cycle named. Property tests: `not(not c)` equals `c`, adding a condition to `all` never widens, `unknown` never matches, the cache returns the same closure for the same key. (AC-F17-5.3) (#464)

- [x] T004 [P] The explainer in `server/src/sections/criteria/domain/explain.ts`: `explain(criterion, snapshot)` returns the `Trace`: the minimal satisfying subtree (every child of `all`, the first true child of `any`, the false child of `not`), each leaf's text from the fact label and the operator template with the fact's value, an `unknown` leaf that names the fact and why, the criterion `id`, `version` and the scope the value came from, and a floor node when a code floor decided. Test first with JSON fixtures per kind; the same function feeds the card popover and the editor preview. (AC-F17-2.1) (#465)

- [x] T005 [P] The floors in `server/src/sections/criteria/domain/floors.ts`: `fast-path` (no `ai.*` input; an open AI finding only removes eligibility), `bulk-prefilter` (human-authored, low risk, every file viewed, required checks green, no open AI findings, content-check minimum, agent PRs never), `risk-tier` (AI never lowers a tier), `auto-review` (only queues a run, backfill off), `urgency` (static list), applied as `result = user AND floor` and reported as trace nodes ("Left out: agent-authored, approve one at a time"); `floors()` lists each floor with its text for the editor. The five-per-batch limit stays in F08's action code. Property tests: no input set makes a guarded kind true that its floor refuses, for every combination of the floor's facts. (AC-F17-4.1, AC-F17-4.2, AC-F17-4.3) (#466)

- [x] T006 The engine facade in `server/src/sections/criteria/domain/engine.ts` and `index.ts`: `createCriteriaEngine({catalogue, operators, providers})` implementing the `CriteriaEngine` contract (`validate` with the catalogue and the strata, `compile`, `evaluate(kind, snapshot)`, `explain`), the `FactProvider` registry (a provider may fill only ids it declares and the catalogue defines; a fact with no provider, or one the PR's platform lacks, is `unknown`) and `buildSnapshot`; the provider contract kit in `packages/contracts/src/criteria.kit.ts` is run over each provider. The public surface in `index.ts` exports the engine, the catalogue, the floors and `registerCriteriaSettings`; nothing else. (AC-F17-2.1) (#467)

- [x] T007 The benchmark `npm run bench:criteria` in `server/src/sections/criteria/bench/` and `scripts/`: 500 synthetic PRs across both platforms against every criterion of `packs/builtin.json` (compiled, snapshots preloaded), the median of 20 runs printed as JSON and the build failed above a ceiling set well under 50 ms (the plan's risk table gives the number and the reasoning); declared a `check` proof in `ac-proof.json` by T035. Test first as a plain test that the benchmark's own harness measures a known loop. (AC-F17-5.3) (#468)

- [x] T008 [P] Register the setting in `server/src/sections/criteria/app/settings.ts` (`registerCriteriaSettings`): key `criteria.items` (a settings key is `<section>.<name>`), `merge-by-id`, default the built-in pack validated at start (an invalid built-in fails the start with its reasons), `minScope` repo, tab `Views and criteria`; `resolveCriteria(scope, who)` (item shape and `id` pattern as [data-model.md](data-model.md) `Criterion.id`) returns the merged set for a repo scope through the resolver only (never a raw read) and marks each item's `from`; a stored criterion that no longer validates is returned disabled with its issues. Integration test over the in-memory settings store and a scope tree: a repo override of the high-risk path list (the `risk.high` parameter) applies to that repo's PRs and to no other; below Global only `enabled` and `params` may differ from the item overridden. (AC-F17-1.2) (#469)

- [x] T009 [P] The history store: `packages/contracts/src/criteria-history-store.ts` (new contract 1.0.0: `append`, `list(criterionId, scopeKey)`, `latest`, `seen`, `markSeen`), the migration for `criterion_version` and `criterion_seen` in `server/src/sections/storage/migrations` owned by `criteria`, the SQLite adapter in `server/src/sections/storage/adapters/sqlite-criteria-history-store.ts`, an in-memory adapter and one store suite over both in `server/src/sections/criteria/test`, with the schema text kept equal by a test as `directory` does. A version number is unique per (owner, scope, criterion) and append-only ([data-model.md](data-model.md) `criterion_version.version`, `criterion_version.action`, `criterion_version.restored_from`; `criterion_seen.last_matched_at` may be NULL). (#470)

- [x] T010 The criteria service in `server/src/sections/criteria/app/service.ts`: `save` (validate with the catalogue, the strata and the floors; refuse a locked item and a save that names a stale `fromVersion`; bump `version` (the service owns it: [data-model.md](data-model.md) `Criterion.version`); write the setting and the history row in one unit of work), `restore` (a new row with the next version and `restoredFrom`), `copy`, `disable`, `delete` (history kept), `reset` (remove an override), and for each a `criteria` Activity entry through a recorder passed in by the composition root and one `criteria.changed` event; `criteria.changed` was already in `InternalEventKind` (change-events 2.0.0), so no contract change. Test first with the in-memory adapters: the version sequence, restore as a new latest, delete keeps history, a stale save refused, an Activity entry per change naming the scope. (AC-F17-1.1, AC-F17-1.3, AC-F17-3.2) (#471)

- [x] T011 The API: `packages/shared/src/api.ts` (routes and TypeBox schemas for list, get, save, copy, disable, delete, versions, restore, facts, floors and views; `LIVE_KEY_CRITERIA`), the handlers in `server/src/sections/criteria/api/handlers.ts` mounted in `server/src/app.ts`, composed by `serviceCompose` in `server/src/service-handlers.ts` (which maps `criteria.changed` to the live key) and by `server/src/bin/dev-sources.ts` for the dev and e2e server, the client methods in `packages/shared/src/client.ts`, and `server/test/criteria-api.test.ts`. A save with a rejected criterion answers the issues, each naming its floor. No route returns a credential. (AC-F17-1.1, AC-F17-4.1) (#472)

## Phase 3: The content check (#153, M1; stands beside the stories)

- [x] T012 [P] The `facts` section scaffold in `server/src/sections/facts/` (the section is in `sections.json` and unbuilt): `domain/file-kind.ts` classifies a path into `source`, `test`, `docs`, `generated`, `lockfile`, `manifest`, `ci-config`, `install-script`, `binary`, `migration` from path rules with a table test of both platforms' real layouts, and the `file.kind` and `file.path` facts as a provider over sync's `changed_file` through sync's `index.ts`. The generic `facts` snapshot builder is F04's; this task adds only what #153 needs. (AC-F17-2.1) (#473)

- [x] T013 Manifest blobs: `server/src/sections/facts/adapters/manifest-blobs.ts` fetches only manifest, lockfile and CI-config blobs, by blob id, once per head commit, through the connector's `getFileContent`, inside the sync budget and cached; a failure or a budget stop leaves the `content.*` facts `unknown`, never `false`. `mocks/github` and `mocks/ado` gain the file-content routes the scenarios need and a scenario for each flag kind below. (AC-F17-4.1) (#474)

- [x] T014 The flags and the `content` fact family in `server/src/sections/facts/domain/content-check.ts` and `app/content-provider.ts`: install or postinstall scripts added or changed, lockfile change without a manifest change, new binaries, generated or vendored code, CI workflow or permission changes and secrets-like strings, each a flag `{code, reason, file}`; the facts `content.newInstallScripts`, `content.newDependencies`, `content.ciConfigChanged` and the flag list are catalogued (T001) and provided; the provider registers in `server/src/registrations.ts`. Test first per flag kind over fixtures from both mocks, a clean PR giving no flag, and no AI input anywhere in the section (a test asserts it imports nothing from `agent-runner`). (AC-F17-2.1, AC-F17-4.1) (#475)

## Phase 4: US1 Rules in Settings (P1)

**Goal**: the built-in views are data, a change applies without a restart, and the rules are editable in Settings.

**Independent test**: on the fixture set, change the fast path's limit in the editor, save, see the queue's view and count change with no reload, restore the earlier version, override one repo.

- [x] T015 [US1] Views as data in `server/src/sections/ranking`: `adapters/queue-facts.ts` is the bridge `FactProvider` for the fixture queue (a `QueueRecord` to the facts the 14 built-in views read; retired fact by fact as the owning sections ship), `domain/views.ts` evaluates the enabled `view` criteria through the engine and the count is the length of the rows the same evaluation selects, `QueueViewId` opens from the 14 literals to a string with the 14 as aliases of the criterion ids (`fast` is `view.low-risk-fast-path`, a custom view is `view.custom.<slug>`) so every existing deep link works, and `packages/shared/src/api.ts` carries the queue's views list from the `views` route. Test first: every view's rows and count equal the engine's, for each of the 14. (AC-F17-1.1) **Done:** the 14 views are the `view` criteria of `packs/builtin.json`, decided by the engine. `server/src/sections/ranking/adapters/queue-facts.ts` is the bridge (a record to the 16 catalogue facts the views read; an unknown exactly where the queue's own rule could not judge a PR) and `adapters/engine-views.ts` compiles the enabled `view` criteria once per id and version and gives each PR one verdict per view; `domain/views.ts` keeps only the built-ins' wording, order and groups, and `selectQueue` takes the rows and the count of a view from the same verdicts, with the not-judged hint from the `unknown` ones. `QueueViewId` is a string with the 14 short ids as aliases (`QUEUE_VIEW_ALIASES` in `packages/shared`), a view that is not an enabled `view` criterion is a 404 (`unknown-view`), and `web/src/sections/ranking` accepts a `view.` id in the address. The real service reads the criteria in force at Global on every read (`server/src/service-handlers.ts`), so turning a view off in the criteria removes it from the queue. To keep membership as it was the pack's three rules that did not say what the queue says were corrected, and the catalogue gained one fact: Waiting on me is `reviewers.viewerRequested` alone (the bridge carries the not-answered-since-the-last-push part until sync gives the response times), My teams reads the new `reviewers.teamRequested` (a team you are in is a requested reviewer; `server/src/sections/criteria`, `docs/criteria-facts.md`), and My PRs needing action reads unresolved threads, a conflict or failing required checks. Proven by `server/src/sections/ranking/test/engine-views.test.ts` (each of the 14, rows and count, against the engine reached through the registered provider), `server/test/real-queue.test.ts` (turn a view off, 404, reset) and the existing views, queue and fixture tests, unchanged in what they expect. Pack version 2, `locked`, the fast-path rule and the parity lists are T016. (#476) The dev launcher `server/src/bin/dev.ts` gives the fixture queue the built-in view set.

- [x] T016 [US1] Pack version 2 and parity in `packs/builtin.json` and `server/src/sections/ranking/test/views.test.ts`: the four platform views get `locked`, the fast-path rule is settled by the owner's answer to question 1 (the pack's rule with the line cap and the no-conflict test added by default), the fixture records carry file kinds, and a parity test over the 50-PR fixture asserts that each default criterion reproduces the agreed membership (the expected lists are written in the test, not derived from the code under test). `check:docs` and the pack validator stay green. (AC-F17-1.1) **Done:** `packs/builtin.json` is 2.0.0: `view.github`, `view.azure-devops`, `view.agent-authored` and `view.all-open` carry `then.locked` (the schema takes it as a boolean; the service already refused a locked criterion, so they are listed and cannot be turned off or changed), and `fastpath.default` (version 2) is the pack's file rule with the not-a-draft, no-conflict and under-300-lines tests added. The Low-risk fast path view reads `fastPath.eligible`, which `adapters/engine-views.ts` defines from the enabled `fast-path` criteria (any true, else unknown if any could not judge, else false). Fixture records carry file kinds (`filesFor` in `adapters/fixture-queue.ts`); a record with no file kinds, as the PR cache has none yet, is not judged on the fast path and the view says so. `server/src/sections/ranking/test/views.test.ts` states the agreed membership of each default view over the 50-PR fixture in the test: 13 are the lists the queue's own predicates gave before T015 (checked against those predicates when written), and the fast path is that list less one dependency bump that edits a manifest, the one change question 1 makes. Also proven by `server/src/sections/criteria/test/pack.test.ts` and `server/test/criteria-api.test.ts` (the four locked, refused with `locked`). (#477)

- [x] T017 [US1] Urgency and auto-review as data, proven at the seam: `server/src/sections/criteria/test/builtin-kinds.test.ts` evaluates the nine built-in `urgency` criteria and the five `auto-review` rules over fixture events and snapshots through `evaluate(kind, snapshot)` and the kit checks (`criterionProblems`): `event.backfill` is false unless opted in, `then` can only queue a run, a floor is applied after the match. Routing F03's Critical list and F10's trigger through the engine are those features' tasks and are recorded as such in their plans. (AC-F17-1.1) **Done:** `server/src/sections/criteria/test/builtin-kinds.test.ts` evaluates each of the nine urgency criteria (three off by default, turned on in the test) as true, false and unknown from facts, with its parameters overridden through the compiler, and each of the five auto-review rules over the events they are bound to (`review.requested`, `pr.opened`, `pr.pushed`) through `engine.evaluate`; a backfill, unknown or missing backfill state starts no run even for a rule with no backfill test of its own (the floor is applied after the match), `then` is only a review to queue and backfill off, and a rule that tries `post` or backfill on is refused by both the kit and the engine. It found that the extension kit's `criterionProblems` refused the `then.review` every built-in auto-review rule carries (and an urgency's `chip`), so `packages/contracts/src/extension-shapes.kit.ts` now allows both, with cases in `packages/contracts/test/extension-shapes.test.ts`. (#478)

- [x] T018 [US1] The queue follows the live channel: `web/src/sections/ranking` refetches its views, counts and rows on `LIVE_KEY_CRITERIA`, the view header shows the criterion's label, **version** and a link to its criteria (`#tab=settings&scope=global&stab=criteria&crit=<id>`), built from `ui` primitives with stories for each state; `e2e/ranking/views-criteria.spec.ts` changes a criterion through the API and sees the view and its count change with no reload at three widths. (AC-F17-1.1) (#479) **Done:** the queue's views now carry `criterionId` and `version` (the version in force: the built-in's plus every edit), and the header of `QueueScreen` shows the view's label, `Criterion version N` and a link to `#tab=settings&scope=global&stab=criteria&crit=<id>` (`criterionHref`). The screen takes the live channel (`browserLive`, handed in by `queueScreen`) and, on `LIVE_KEY_CRITERIA`, reads the queue again in place through `useLoad`'s `refresh`: the rows stay on screen, and a failed refresh keeps them. The link is a plain anchor styled in `queue.css`: `ui` has no link primitive, and an in-app address needs none. Stories `CriterionInTheHeader` and `FollowsTheCriteria`; `e2e/ranking/views-criteria.spec.ts` changes a criterion through the API against the real stack and sees the view, version and count change with no reload at the three widths.

- [x] T019 [US1] The panel: `web/src/sections/criteria/` (CriteriaPanel listing by group, a row per criterion with its state, version and scope, locked built-ins read-only, the floors listed locked, an empty and an error state, a "matches nothing for 30 days" note from `criterion_seen`), registered through the shell's `settingsPanels` in `web/src/main.tsx`; `criteria` gains `ui` in `dependsOn` in `sections.json` and `docs/architecture.md` with `npm run gen:depcruise`; Storybook stories for every state. (AC-F17-1.1) (#480) **Done:** `web/src/sections/criteria/CriteriaPanel.tsx` (Settings, Views and criteria): the criteria in force at Global by group, a row each with On, Off or does-not-validate (with the issue), version and where it comes from, the platform views and the floors tagged locked and read only, loading, empty and error states, and a note "Matches nothing" with the day it last matched; it reads again in place on `LIVE_KEY_CRITERIA` and keeps the list if that read fails. Registered in `web/src/main.tsx`; `criteria` depends on `ui` (`sections.json`, `docs/architecture.md`, `npm run gen:depcruise`). The note needed what `criterion_seen` holds, which nothing wrote or read yet, so in `server/src/sections/criteria` the service gains `observe` (kept at most once an hour while unchanged) and `quiet` (30 days), the criteria list gives `matchesNothingSince`, and the queue (`server/src/sections/ranking/domain/queue.ts`, `adapters/engine-views.ts`, wired in `server/src/service-handlers.ts`) tells it what each view found, only for a view judged over every open PR, never for one with unknown PRs. Stories for each state; `e2e/criteria/panel.spec.ts` at three widths with the accessibility check. The page now has two live listeners (this panel and the Identity panel), each with its own socket, so `e2e/directory/identity.spec.ts` sends its live message to every socket it sees instead of only the last one.

- [x] T020 [US1] The editor in `web/src/sections/criteria/Editor.tsx`: fact picker from the catalogue (label, type, owner, "not available yet", deprecated), typed operator and value pickers, `all`, `any` and `not` groups within the depth limit, params, on and off, Save as next version, the issues of a refused save shown inline with the floor named, and the two-windows refusal showing the newer version; the condition rows reflow at 390 px. The shell hands Settings panels the address's parameters and a way to change them (`SettingsPlace` in `web/src/shell/app/Screens.tsx` and `web/src/shell/Shell.tsx`, tested in `web/src/shell/Shell.test.tsx`), so the editor opens the criterion `crit=` names and Back returns to what was open. Component tests with Testing Library, stories for each state. (AC-F17-1.1) (#481) **Done:** `web/src/sections/criteria/Editor.tsx` (with `editor-model.ts`, `FactPicker.tsx`, `ValueInput.tsx`, `Conditions.tsx`, `Params.tsx`, `ReasonButton.tsx`, `editor.css`), opened from the panel's Edit button and from the queue header's link (`crit=` in the address, so Back closes it). The fact picker lists the catalogue by group and says each fact's type, who fills it, "Not available yet", deprecated, AI advisory, platform-only and viewer-relative; the operators and the value input follow the fact (a number, a choice, a list, a length of time, a range, yes or no, text or patterns). Conditions are a tree of `all`, `any`, `not` and the three file conditions, with a menu on each node (wrap, take out, remove), Add a condition and Add a group, held to the service's limits (8 deep, 64 nodes) with the reason in the item itself. Parameters are declared (name, type, default, limits), read by a condition (a duration keeps its unit) and cannot be removed while one uses them. A value not yet given is blank, never 0, and Save as next version waits for it. Save posts `fromVersion` and the service owns the number; a refusal lists each reason under its condition or parameter with the floor named, and the two-windows refusal shows the newer version with "Load version N and drop my edits" or "Keep my edits and start from version N". Locked views and floors show why they cannot be edited and disable the control. `GET /criteria/facts` gains each fact's `section`; the shell's `settingsPanels` gets the address parameters as a second argument. Component tests, stories for each state and `e2e/criteria/editor.spec.ts` at three widths (axe, keyboard only, no sideways scroll, screenshots). Not here (T021 to T023): the live preview, per-scope overrides, history; the editor edits the Global version and leaves `then` as it is.

- [ ] T021 [US1] History and restore in `web/src/sections/criteria/History.tsx`: versions with who, when and the action, a version opened read-only against the current, "Restore" making a new latest version; a screen-reader name for each row. (AC-F17-1.3) (#482)

- [ ] T022 [US1] Scope overrides: the panel shows, per criterion, which scopes override it and the count, offers an `enabled` and `params` override at the scope in the address (`scope=`) and Reset; the override count is returned by the list route for F11's Settings tree to show beside the scope (the tree itself is F11's #33). (AC-F17-1.2) (#483)

- [ ] T023 [US1] `e2e/criteria/rules.spec.ts` at 390, 768 and 1440: change a condition and save (the view's members and count change, an Activity entry appears), restore an earlier version (it is the new latest), override one repo's fast-path paths (only that repo's PRs move). Tagged `@AC-F17-1.1`, `@AC-F17-1.2`, `@AC-F17-1.3`; screenshots of the editor. (AC-F17-1.1, AC-F17-1.2, AC-F17-1.3) (#484)

## Phase 5: US2 Why it matched (P1)

**Goal**: any PR in a rule-driven view can say why, in one click, and the editor shows the effect before saving.

**Independent test**: open a PR in the fast-path view and read each condition with its value; change a condition in the editor and read who would join and leave.

- [ ] T024 [US2] The explain and preview routes: `GET /api/v1/criteria/:id/explain?pr=` returns the `Trace` with the version and scope, and `POST /api/v1/criteria/preview` takes a draft criterion and returns the PRs that would join and leave with each one's per-condition trace, over the queue port's current PRs, never writing anything; typed in `packages/shared/src/api.ts`, with `server/test/criteria-explain.test.ts` over the fixture and the content-check mocks. (AC-F17-2.1, AC-F17-2.2) (#485)

- [ ] T025 [US2] The reason on the card: `web/src/sections/ranking` opens the card's reason popover and the header's criteria link on the same explanation (each condition, the PR's value, pass, fail or unknown with the reason), as text never markup, from `ui` primitives; stories for pass, fail, unknown and a floor node. (AC-F17-2.1) (#486)

- [ ] T026 [US2] The live preview in the editor: `web/src/sections/criteria/Preview.tsx` calls the preview route as a condition changes (debounced, the last answer kept on screen while the next loads), lists who would join and leave and each PR's per-condition pass or fail. (AC-F17-2.2) (#487)

- [ ] T027 [US2] `e2e/criteria/why.spec.ts` at three widths: the fast-path card's reason lists each condition with its value on a GitHub and an Azure DevOps PR, a PR with a new install script (T014) is absent and says why, an unknown fact (no team p75) says so, and the editor's preview shows join and leave before saving. Tagged `@AC-F17-2.1`, `@AC-F17-2.2`. (AC-F17-2.1, AC-F17-2.2) (#488)

## Phase 6: US3 New views (P1)

**Goal**: a lead copies a view, changes it and finds it in the queue under Custom.

**Independent test**: copy "Past p75 wait", change a condition, name it; see it under Custom with a count; turn it off.

- [ ] T028 [US3] "New view from this one": `web/src/sections/criteria/NewView.tsx` (name, group Custom, the copy opens in the editor), the Custom group and its counts in the Full queue sidebar (`web/src/sections/ranking`), the enabled views listed by `GET /api/v1/criteria/views` for Focus to use as filters, and Turn off and Delete (history kept, the view gone from the queue and the list) with a confirm. A name that makes an id already in use is refused with the next free one offered. (AC-F17-3.1, AC-F17-3.2) (#489)

- [ ] T029 [US3] `e2e/criteria/custom.spec.ts` at three widths: copy, rename, change a condition, save; the view is in the queue under Custom with a count equal to its rows; turn it off and it leaves the queue; its history is still readable. Tagged `@AC-F17-3.1`, `@AC-F17-3.2`; screenshot of a custom view. (AC-F17-3.1, AC-F17-3.2) (#490)

## Phase 7: US4 Floors (P1)

**Goal**: no rule, written or imported, can weaken a floor, and the floors are visible.

**Independent test**: try to save and import criteria that read `ai.*` in a fast path or a bulk pre-filter or carry a write key; check a medium-risk and an agent-authored PR stay out of bulk.

- [ ] T030 [US4] The rejection paths end to end: a hostile corpus in `server/src/sections/criteria/test/hostile.test.ts` (an `ai.*` fact in `fast-path`, `bulk-prefilter`, `risk-tier` and `agent-detector`; every write key in every kind's `then`; a regex-looking or script-looking value; depth 9; 65 nodes; 201 criteria; an unknown fact and operator; a cycle) each rejected by `validate` and by the save route with the floor named, and the editor shows the refusal with the floor's name. (AC-F17-4.1) (#491)

- [ ] T031 [US4] The no-write proof: `server/test/criteria-no-write.test.ts` and `e2e/criteria/floors.spec.ts` run a save, a restore, an evaluation of every kind and a preview against the mock platforms and assert their request logs hold no non-read request and the Activity log no `post`; the editor lists each floor, locked, with no control to change it. Tagged `@AC-F17-4.2`. (AC-F17-4.2) (#492)

- [ ] T032 [US4] The bulk floor proof: `server/test/criteria-bulk-floor.test.ts` over the API with a pre-filter that matches everything: a medium-risk PR and an agent-authored PR are still refused, each with its reason from the floor's trace, and a PR with a new install script is refused for the content-check minimum; the floor is exported as `bulkEligibility(snapshot)` for F08's action code, which keeps the five-per-batch limit. Tagged `@AC-F17-4.3`. (AC-F17-4.3) (#493)

## Phase 8: US5 Packs and scope (P2, M4)

**Goal**: move a client's rules between machines safely.

**Independent test**: export, import on a clean data directory and compare; import a pack with an unknown fact, an unknown operator and a floor violation.

- [ ] T033 [US5] Export and import in `server/src/sections/criteria/app/pack.ts` and the routes: export writes `{packVersion, schemaVersion, facts, criteria}` with each criterion's version; import runs `validatePack` with the catalogue, then the floors and the strata, rejects each failing criterion with its reasons and a duplicate id, adds the rest (one history row each, action `import`, one Activity entry for the import), and refuses an oversized or deeper pack whole. Test first with a good, a partial and a hostile pack, and a round trip to the same views. (AC-F17-5.1, AC-F17-5.2) (#494)

- [ ] T034 [US5] The pack UI and its proof: `web/src/sections/criteria/PackDialog.tsx` (Export, Import with a file chooser, the rejected list with reasons), `e2e/criteria/pack.spec.ts` at three widths (export, import on a clean data directory gives the same views; an import with rejections lists them and adds the rest). Tagged `@AC-F17-5.1`, `@AC-F17-5.2`; screenshot of an import with rejections. (AC-F17-5.1, AC-F17-5.2) (#495)

## Phase 9: Polish and cross-cutting

- [ ] T035 `ac-proof.json` for this feature (declaring AC-F17-5.3 `check` with `bench:criteria`, AC-F17-4.1 to 4.3 and AC-F17-1.2 `integration` where the proof is not Playwright, and AC-F17-1.1 and AC-F17-3.1 proven on the queue with Focus and notifications left to F03 and F15 per question 4), and `npm run check:ac` green for every AC. (all ACs) (#496)

- [ ] T036 Retake `docs/visuals/F17-criteria/` with `scripts/shoot-visuals.sh docs/visuals/F17-criteria` against the built screens (the three shots in `shots.tsv`, plus the history, the preview and the import with rejections if the owner wants them in the epic); view each image before committing. (SC-F17-2) (#497)

- [ ] T037 Docs: `docs/architecture.md` (the `criteria` row: `ui` in the dependencies, the tables `criterion_version` and `criterion_seen`, and the `criteria_result` decision of question 3), `skills/prdash-specs/SKILL.md` or the storage skill where they name criteria, the generated `docs/criteria-facts.md` linked from the contributing docs ("how to add a fact"), and `npm run check:docs` green. (SC-F17-1) (#498)

- [ ] T038 `/speckit-converge` after the first stories land: append the convergence phase to this file, with the F03, F08, F10 and F15 consumer ACs that now have an engine to call. (all) (#499)

---

## Dependencies and order

```text
Phase 2  T001 T002 (parallel) -> T003 -> T004 T005 (parallel) -> T006 -> T007 ; T008 T009 (parallel, after T006) -> T010 -> T011
Phase 3  T012 -> T013 -> T014                      (parallel to Phase 4 from T015; the fast-path e2e T027 needs it)
Phase 4  T015 -> T016 -> T018 ; T017 ; T019 -> T020 -> T021 -> T022 -> T023           (T015 needs T006 T008 T011; T019 needs T011)
Phase 5  T024 -> T025 T026 -> T027                 (needs T006 T011; T027 needs T014)
Phase 6  T028 -> T029                              (needs T020)
Phase 7  T030 T031 T032                            (need T010 T011; T031 needs the mocks' request log)
Phase 8  T033 -> T034                              (M4; needs T010 T030)
Phase 9  T035 -> T036 ; T037 ; T038                (after the stories)
```

**Smallest useful release inside F17 (the M1 spine)**: T001 to T011 (engine, setting, versions, API), T012 to T014 (content check), T015 to T018 (built-in views as data, parity, the queue following the live channel and the header's criteria link) and T024 and T025 (explain, the reason on the card). That is #119, #120 and #153: the views the queue shows are data and every PR explains itself, with no editor yet. M2 adds T019 to T023, T026 to T029 and T030 to T032 (#121); M4 adds T033 and T034 (#122).

## Task to issue

| Issue | Task | Slice |
|---|---|---|
| #462 | T001 | #119 |
| #463 | T002 | #119 |
| #464 | T003 | #119 |
| #465 | T004 | #119 |
| #466 | T005 | #119 |
| #467 | T006 | #119 |
| #468 | T007 | #119 |
| #469 | T008 | #120 |
| #470 | T009 | new |
| #471 | T010 | new |
| #472 | T011 | new |
| #473 | T012 | #153 |
| #474 | T013 | #153 |
| #475 | T014 | #153 |
| #476 | T015 | #120 |
| #477 | T016 | #120 |
| #478 | T017 | #120 |
| #479 | T018 | #120 |
| #480 | T019 | #121 |
| #481 | T020 | #121 |
| #482 | T021 | #121 |
| #483 | T022 | #121 |
| #484 | T023 | #121 |
| #485 | T024 | #119 |
| #486 | T025 | #119 |
| #487 | T026 | #121 |
| #488 | T027 | #153 |
| #489 | T028 | #121 |
| #490 | T029 | #121 |
| #491 | T030 | #119 |
| #492 | T031 | #119 |
| #493 | T032 | #119 |
| #494 | T033 | #122 |
| #495 | T034 | #122 |
| #496 | T035 | #119 |
| #497 | T036 | #121 |
| #498 | T037 | #119 |
| #499 | T038 | #118 |

**Format check**: every task line above ends with its issue reference. None carries scope that is not in the epic's ACs or in a prerequisite it names.

## Phase 10: Convergence

`/speckit-converge` on 2026-12-17, run from `main` after T001 to T014 merged (the engine, the setting, the history store, the API, and the content check). Checked: FR-001 to FR-005, FR-008, FR-010 to FR-015, AC-F17-4.1 to 4.3 and 5.3 at the engine level, AC-F17-2.1 and 4.1 for the content check, plans D1 to D6 and ADR-0014, and constitution I, II, IV, V, X and XI, against the code in `server/src/sections/criteria`, `server/src/sections/facts`, `packages/shared/src/api.ts`, `server/src/app.ts`, `server/src/service-handlers.ts` and the mocks. The engine, the catalogue, the operators, the floors, the explainer, the setting, the history store, the service and its API are present and tested; the content check's flags are proven against both mocks, and its secret scan and parsers are timed on hostile lines (`facts/test/hostile.test.ts`). Two gaps found (both about the product, not the tests), one polish item; no constitution violation. Not repeated here because an open task already covers them: views as data (T015), the queue's use of the engine (T015 to T018), the panel and editor (T019 to T023), preview and explain (T024 to T027), custom views (T028, T029), the hostile corpus, no-write and bulk-floor proofs (T030 to T032), packs (T033, T034) and `ac-proof.json` (T035). Known limits kept as documented, not gaps: the content check reads at most 12 manifest, lockfile and CI files of 256 KiB each per PR and answers `unknown` past that, and a file-content read costs one request each inside the sync budget.

- [x] T039 HIGH: mount the criteria routes in the real service and in foreground mode per AC-F17-1.1 and T011 (partial). `serviceCompose` builds the handlers, but `startService` in `server/src/sections/service/process.ts` does not accept or pass them to `buildApp`, so only `dev.ts` serves `/api/v1/criteria`. Add them, with a real-service integration test (list, save as the next version, versions, the `criteria.changed` live key) in `server/test/`. (AC-F17-1.1) **Done:** `startService` takes `criteria` from `compose` and passes it to `buildApp` (foreground mode goes through the same function), proven on a real service by `server/test/criteria-mount.test.ts`: the built-ins list, a save is the next version, a floor refusal names the floor, `criteria.changed` reaches an open socket, no route answers without the launch token. (#596)

- [x] T040 Compose the criteria engine and the fact providers in the product per FR-001, FR-014 and plan: facts (partial). `createFactProviders` (`server/src/registrations.ts`) and `createCriteriaEngine` are built, but nothing composes them with the PR cache, the connectors' `getFileContent` and sync's reserve check, so the installed app never has a `content.*` fact. Wire it in the composition roots and prove it on a real service and worker over `mocks/scenarios/content-check.json`: an added install script is `true` with its flag, unreadable blobs are `unknown`. T015 reads this bridge. (AC-F17-2.1, AC-F17-4.1) **Done:** `serviceCompose` builds the engine with `createFactProviders` (`server/src/fact-providers.ts`, re-exported by `registrations.ts`) over the cache through the exclusion filter; the blob reader makes the source's connector reads from the credentials section's token source (kept per source and per credential in force: replacing or removing the credential in a running service is seen by the next read; the token is read at the moment of use), inside the `sync.rateReservePercent` reserve (`belowReserve` is the one new export from `server/src/sections/sync/index.ts`); `ManifestBlobsDeps.reader` in `server/src/sections/facts` may now be async. The worker evaluates nothing yet, so it composes no engine. Proven by `server/test/content-facts.test.ts` on the real-stack harness over `content-check`. (#597)

- [ ] T041 Log stopped content checks under `prdash:facts:manifest-blobs` per Constitution XI (partial, LOW): a budget stop, a rate limit or a failed read leaves the `content.*` facts `unknown` with no log line saying why. Log the reason and counts, never a path's content or PR text, with a test that a token-shaped value does not reach the log. A plain repo issue, off the board. (#598)

- [x] T042 `file.kind` calls source code docs or tests (bug, found by the agent review trial #583): in `server/src/sections/facts/domain/file-kind.ts`, `DOC_NAMES` accepts any extension, so `security.ts`, `history.go` and `changes.py` are `docs`, and the unanchored `TEST_NAME` patterns make `Latest.cs`, `Contest.java` and `Interest.cs` `test`, so a "docs and tests only" rule could pass a PR that changes code. Limit doc names to no extension or a text one, match the `*Tests.cs` and `*Spec.rb` conventions on the name as written, and add the negative cases to `server/src/sections/facts/test/file-kind.test.ts`. AC-F17-2.1 (#603)

- [x] T043 The auto-review floor lets an unknown backfill state start a run (bug, found by the agent review trial #583): in `server/src/sections/criteria/domain/floors.ts` the check `!is(s, 'event.backfill', true)` passes when the fact is missing or unknown; make unknown refuse, with a test. `floorTier` returns its first argument whatever the AI says and its test proves nothing: say in the code that it is a placeholder until a tier is composed. AC-F17-4.1 (#604)

- [x] T044 Make the hostile-input timing test independent of machine load (bug, #655): `server/src/sections/facts/test/hostile.test.ts` takes the best of up to three runs, and a run past ten times the limit still fails at once. (#655)

- [x] T045 [US1] The queue's records carry file kinds and a risk tier from the PR cache, so the fast path is not empty on real data (follows T016): `server/src/sections/ranking/adapters/cache-queue.ts` gives each record the kind of every changed file from the paths sync already caches (GitHub, Azure DevOps and the mock all store them; no platform read is added), the bridge in `adapters/queue-facts.ts` answers `content.ciConfigChanged` and `content.newInstallScripts` by running the content check with no blob read (false where the paths decide it, unknown where a manifest or CI file would need its blob), and `adapters/engine-views.ts` defines `risk.tier` from the enabled `risk-tier` criteria before it defines `fastPath.eligible` (the highest tier that holds, unknown while a higher tier could not be judged, unknown if none is enabled). Test first: `server/test/ranking-cache-queue.test.ts` (a docs or tests PR with green checks is on the fast path; source, conflicted, draft, over-cap, unknown-size and manifest PRs are not), `engine-views.test.ts` (the tier rule), and `e2e/ranking/fast-path.spec.ts` over the real service and worker syncing the new `fast-path` mock scenario (`mocks/scenarios/fast-path.json`, seven PRs of `docs-lab`: two docs or tests PRs with green checks and no conflict, and one each that is source, red, unchecked, a draft, conflicted), where the Low-risk fast path lists exactly the two. `npm run dev:mock` serves the 50-PR fixture queue, which already lists the fast path; the cache queue is what the real stack proves. The card's own risk label stays "unknown" until F04 shows the tier. (AC-F17-1.1) (#687)

- [x] T046 [US1] List the `ai-quarantine` floor with its words (follows T020): `server/src/sections/criteria/domain/floors.ts` lists it (no kind, no check: it is applied when a criterion is saved) so `GET /criteria/floors` and the editor's refusal name it in words, not by its id; `server/src/sections/criteria/test/floors.test.ts` ties every floor id a refusal can name to the list. No change to what any floor refuses. (AC-F17-4.2) (#717) **Done:** as described.

- [x] T048 [US1] Declare the fast path's line cap and file kinds as parameters (follows T022): `packs/builtin/_pack.json` is 2.1.0 and `fastpath.default` (`packs/builtin/0410-fastpath.default.json`) is version 3, with `maxLines` (integer, 300, 1 to 5000) and `kinds` (string list, docs, test, lockfile) read by its condition in place of the literals, so a repo or org can override them (AC-F17-1.2) and the shipped rule is unchanged (the parity test over the fixture still holds, and `server/src/sections/ranking/test/engine-views.test.ts` proves a changed default moves a PR). Nothing else in the pack changes; no `ai.*` input is added. (#740)

## Paused (2026-12-17)

F17 is paused after the engine and the content check so the queue can run on real PRs first (owner decision D4). Nothing here is left unmerged: no branch or worktree change is outstanding.

**Works today** (merged to `main`, covered by tests): the fact catalogue (43 facts and the documented families), the 12 operators, the three-valued compiler and evaluator, the explainer, the floors, the engine facade and its benchmark (`npm run bench:criteria`), the `criteria.items` setting with the built-in pack, the history store (`criterion_version`, `criterion_seen`, migrations 12 and 13 on `main`), the criteria service and its API with the live key, and the `facts` section: `file.kind`, `file.path`, the manifest-blob reader (cached per head commit and base branch, stopped answers never cached) and the `content.*` facts with their flags. The dev and e2e server (`dev.ts`) serves the criteria routes over the mocks.

**Built but not used yet**: `createFactProviders` and `createCriteriaEngine` are called only from tests and the dev server (T040); the criteria routes are not mounted in the installed app (T039); `packs/builtin.json` drives no view (the queue's views are still code in `ranking/domain/views.ts`); no screen reads any of it.

**Next task**: T039 and T040 first (a small step, they make the engine reachable in the product), then T015, views as data in `ranking`, which is the start of the M1 spine. After the real queue (F02 T020 to T022) lands, the queue's records carry real facts and T015's bridge provider has something true to read. F01's converge (T034) and F17's T038 wait on the first stories.

**A newcomer must know**: a criterion is data (id `<kind>.<name>`, schemaVersion `1.0.0`, a `when` of `all`/`any`/`not`, a closed `then`); a fact that is missing is `unknown` and a criterion matches only on `true`; floors are code applied after the criterion and `ai.*` facts are rejected in the floor kinds; the `facts` section must not import `agent-runner`; a manifest or CI line is hostile text (the secret scan is one linear pass and skips lines over 2,000 characters, which makes the check incomplete, never "no secret"); and `check:secrets` scans `mocks/scenarios` and the fixture folders, so a test secret-like value is built at run time or is not token-shaped.

| Issue | Task | Slice |
|---|---|---|
| #596 | T039 | #119 |
| #597 | T040 | #153 |
| #598 | T041 | #153 |
| #603 | T042 | #473 |
| #604 | T043 | #466 |
| #655 | T044 | #153 |
| #687 | T045 | #120 |
| #717 | T046 | #121 |
| #740 | T048 | #121 |
