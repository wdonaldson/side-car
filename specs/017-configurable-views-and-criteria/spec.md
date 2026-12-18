# Feature Specification: F17 Configurable views and criteria

**Feature Branch**: `f17-criteria` (the planning PR is `f17-criteria-plan`)

**Created**: 2026-12-17

**Status**: Specified (planned; nothing is built beyond F00's schema, validator, pack validator and `packs/builtin.json`; tasks are not yet sub-issues)

**Input**: Epic #118, pulled with `/speckit-github-pull 118`

## Source *(mandatory)*

- **Epic**: [#118](https://github.com/wdonaldson/side-car/issues/118), pulled 2026-12-17 (snapshot in `github/`)
- **Milestone(s)**: M1 (engine, built-in views as data, content check), M2 (editor and preview), M4 (rule packs)
- **Walkthrough**: [`#tab=settings&scope=global&stab=criteria&crit=fast`](../../docs/learn/review-queue.html#tab=settings&scope=global&stab=criteria&crit=fast), [`#tab=queue&view=fast`](../../docs/learn/review-queue.html#tab=queue&view=fast), [`#tab=settings&scope=global&stab=criteria&crit=big`](../../docs/learn/review-queue.html#tab=settings&scope=global&stab=criteria&crit=big)
- **Plan, data model, tasks**: [plan.md](plan.md), [data-model.md](data-model.md), [tasks.md](tasks.md). The epic's Execution block and the board status are not written yet: they wait for the owner's approval of this plan.
- **Built already** (F00): the criterion schema and validator ([`criteria/domain/schema.ts`](../../server/src/sections/criteria/domain/schema.ts)), the pack validator (`pack.ts`), the contracts (`packages/contracts/src/criteria.ts` and its kit), the built-in pack ([`packs/builtin.json`](../../packs/builtin.json): 40 criteria over 43 facts), the Activity `criteria` entry, [ADR-0014](../../docs/adr/0014-criteria-engine.md). **Not built**: the fact catalogue, operators, compiler, evaluator, explainer, floors, versions, API, editor, and every consumer. Today the Full queue's views are code ([`ranking/domain/views.ts`](../../server/src/sections/ranking/domain/views.ts)).

## Constitution check *(mandatory)*

- **I. An approval means a person read the change**: no criterion can approve. The `then` of every kind is closed (no post, approve, merge, vote or reviewer change: AC-F17-4.2), and "approve" is not a criterion at all. The bulk pre-filter floor keeps its hard limits (human-authored, low risk, every file viewed, at most 5) whatever a criterion says (AC-F17-4.3).
- **II. AI is advisory**: the `ai` fact origin is quarantined by the validator in `risk-tier`, `fast-path`, `bulk-prefilter` and `agent-detector`; a criterion that tries is rejected on save and on import with the floor it breaks (AC-F17-4.1). AI findings can remove a PR from the fast path or bulk eligibility, never add one, and never set the risk tier.
- **III. GitHub holds the scope; the loop closes there**: the ACs below are the epic's, with its IDs and wording. Where the epic is silent the spec lists a question rather than inventing a rule; every task is a sub-issue once the owner approves.
- **IV. Nothing posts without a click**: criteria only group, rank and notify. The engine has no write port, and a test over the mock platforms' request log shows no write after a save, an import or an evaluation (AC-F17-4.2).
- **V. Safe by construction**: a pack is untrusted input: bounded (depth 8, 64 nodes, 200 criteria), validated before anything is stored, with no regular expression and no script. PR titles, bodies and comments reach a criterion only through `containsAny` with literal strings and can never change a criterion. A criterion stores no credential.
- **VI. Both platforms or it isn't done**: facts are normalised across GitHub and Azure DevOps by the connectors; a fact one platform lacks is marked in the catalogue and is `unknown` for that platform's PRs (see Platform notes). The built-in views and the content check are proven over both mocks.
- **VII. Built to grow**: this is the principle the feature exists for. A new fact is a new provider entry (the code extension point); combining facts is configuration, versioned and resolved through the scope cascade. Views, urgency, auto-review rules, risk tiers, fast path and bulk pre-filters are data.
- **VIII. Calm by default**: a criterion that cannot be evaluated (a fact is missing) is "unknown" and leaves the PR out, saying why; a stored criterion that no longer validates is disabled and flagged in the editor, never a crash; an edit applies on the next render without a restart and nothing notifies because of it.
- **IX. Evidence over assertion**: every AC has a tagged proof ([plan.md](plan.md#proof-for-every-ac)); the 50 ms budget is a benchmark that fails the build; screenshots come from the running app on fixture data.
- **X. Proven by section** and **XI. Transparent by default**: `criteria` is its own section (tier 1, `prdash:criteria`) with a test-first unit suite (a table per operator, property tests for the floors) and a proof suite in `e2e/criteria`. Every save, restore, import and delete is an Activity entry with who, when, the version and the scope; the explanation is the product's answer to "why".
- **XII. Every screen, every device**: the editor, the preview and the history are built from the shared layout primitives and `ui`, and proven at 390, 768 and 1440; touch targets are at least 44 px; the condition rows reflow, they do not scroll sideways.

## Visuals *(mandatory for anything a user sees)*

| View | What it shows |
|---|---|
| ![Criteria editor](../../docs/visuals/F17-criteria/criteria-editor.png) | Settings → Views and criteria: the fast path as rules over PR facts, the safety floors, and a live preview of why each PR matches. Deep link `#tab=settings&scope=global&stab=criteria&crit=fast`. |
| ![Queue criteria link](../../docs/visuals/F17-criteria/queue-criteria-link.png) | Every rule-driven view links to its criteria and version. Deep link `#tab=queue&view=fast`. |
| ![Attention view with any](../../docs/visuals/F17-criteria/criteria-attention.png) | An attention view with "any" matching: size or file count. Deep link `#tab=settings&scope=global&stab=criteria&crit=big`. |

The acceptance criteria win where a picture differs. Retake with `scripts/shoot-visuals.sh docs/visuals/F17-criteria`.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See and change the rules behind each view (Priority: P1)

An admin opens Settings → Views and criteria, sees the rule behind each view, changes a condition, previews the effect and saves. The view, its count and everything that reads it use the new version without a restart. In this app the admin is the user: there are no roles in v0.1.

**Why this priority**: policy that lives in code is a release per change; this is the reason the feature exists.

**Independent Test**: on the fixture set, open the Low-risk fast path, change the line limit, see the preview, save, and watch the queue's view and count change; restore the earlier version.

**Acceptance Scenarios** (IDs from the epic; never renumber):

- **AC-F17-1.1** **Given** Settings → Views and criteria, **when** an admin changes a condition and saves, **then** the view's members, its count, Focus filters and notifications use the new version without a restart, and the change is in the Activity log.
- **AC-F17-1.2** **Given** a repo-level override of the fast-path paths, **when** PRs from that repo are evaluated, **then** the override applies to them only and the Settings tree shows the override count.
- **AC-F17-1.3** **Given** a criterion's history, **when** the admin restores an earlier version, **then** it becomes the new latest version.

---

### User Story 2 - See why a PR is in a view (Priority: P1)

A reviewer opens the reason on a card, or the criteria link in a view's header, and sees each condition with the PR's value and whether it passed. Editing a condition shows, before saving, which PRs would join or leave.

**Why this priority**: a grouping nobody can explain is not trusted.

**Independent Test**: open a PR in the fast-path view, read each condition and value; in the editor change a condition and read the preview.

**Acceptance Scenarios**:

- **AC-F17-2.1** **Given** a PR in a rule-driven view, **when** the user opens the card's reason popover or the view's criteria link, **then** each condition is shown with the PR's value and pass or fail.
- **AC-F17-2.2** **Given** the editor, **when** a condition changes, **then** the preview updates over current PRs before saving, showing which PRs would join or leave.

---

### User Story 3 - Create a view by copying one (Priority: P1)

A lead copies a view, changes its conditions and names it ("Infra changes waiting over 4 hours"). It appears in the Full queue under Custom with a count and can be used as a Focus filter. Turning it off or deleting it removes it and keeps its history.

**Why this priority**: teams differ; the lead should not need a developer to add a view.

**Independent Test**: copy "Past p75 wait", change a condition, save; find it under Custom with a count; turn it off; find its history.

**Acceptance Scenarios**:

- **AC-F17-3.1** **Given** any criterion, **when** the admin chooses "New view from this one", names it and saves, **then** it appears in the Full queue under Custom with a count, and can be used as a Focus filter.
- **AC-F17-3.2** **Given** a custom view, **when** it is turned off or deleted, **then** it disappears from the queue and Focus, and its history is kept.

---

### User Story 4 - No rule can weaken a safety floor (Priority: P1)

An owner knows that nothing a person writes in a criterion, or imports in a pack, can let AI output put a PR on the fast path or in bulk eligibility, or approve, merge or post anything. The floors are code, applied after every criterion, and shown locked in the editor.

**Why this priority**: it is principles I, II and IV as a property of the data model. Without it the editor is a hole in the product's promises.

**Independent Test**: try to save and to import criteria that read `ai.*` in a fast path or a bulk pre-filter, or carry a `post` key; check that a medium-risk and an agent-authored PR stay out of bulk whatever the pre-filter says.

**Acceptance Scenarios**:

- **AC-F17-4.1** **Given** a criterion that uses AI findings to add PRs to the fast path or bulk eligibility, **when** saved or imported, **then** it is rejected with the floor it breaks.
- **AC-F17-4.2** **Given** any criterion, **when** a PR matches, **then** nothing is posted, approved or merged; the floors are applied after the criterion and listed, locked, in the editor.
- **AC-F17-4.3** **Given** a bulk pre-filter that matches a medium-risk or agent-authored PR, **when** bulk approve is checked, **then** that PR is still refused with the reason.

---

### User Story 5 - Move rules between machines and override by scope (Priority: P2)

A consultant exports a client's views as a rule pack and imports it on another machine; the repo or project overrides work through the scope cascade. Import is safe: bad criteria are rejected and listed, the rest are added.

**Why this priority**: it matters after the editor works, and it is the way a client's policy travels.

**Independent Test**: export, import on a clean data directory and compare the views; import a pack with an unknown fact, an unknown operator and a floor violation.

**Acceptance Scenarios**:

- **AC-F17-5.1** **Given** a set of criteria, **when** exported, **then** the rule pack holds them with versions and can be imported elsewhere to the same result.
- **AC-F17-5.2** **Given** a pack with unknown facts, operators or floor violations, **when** imported, **then** those criteria are rejected and listed, and the rest are added.
- **AC-F17-5.3** **Given** 500 PRs and every criterion on, **when** a sync completes, **then** evaluation finishes in under 50 ms on a 2020-era laptop.

---

### Edge Cases

From the epic:

- **A fact is missing for a PR** (for example no team p75 yet): the condition is "unknown", the PR is not in the view, and the explanation says why.
- **A criterion matches nothing for 30 days**: the editor says so.
- **Two criteria with the same name at different scopes**: the nearer scope wins, as with every setting.

Added by this spec (none changes an AC):

- **A stored criterion no longer validates** (a fact was removed in a later catalogue, or a pack was written by hand): it is disabled and shown with its reasons; the other criteria keep working.
- **Two editors save the same criterion** (two windows): the second save names the version it started from and is refused with the newer one shown, never silently overwritten.
- **A built-in view is edited**: the edit is an override at that scope, and "Reset to built-in" removes it. Platform views (Waiting on me, Replies waiting on me, My teams, My PRs needing action) are listed but locked.
- **A value is not given yet, or a refused save has several reasons** (the editor): a value starts blank, never 0 or false, and Save as next version is disabled, with the reason, until every value and parameter is filled; a refusal lists each reason under the condition, group or parameter it belongs to and names the floor when one refused it; the form stops at the depth and size limits and says why in the control, so a person is told before the service has to refuse.
- **A scope overrides a criterion** (AC-F17-1.2): below Global a scope may change only whether a criterion is on and its parameters' values; the PRs of that repository (or of the org or source) are judged by the result, and every other PR by Global's. A view turned off at a repository leaves that repository's PRs out of it. A repository's own override is nearer than its org's. Reset removes the override and keeps its saved versions in the history. The panel lists, per criterion, every scope that overrides it, and the list route returns each scope's override count for F11's Settings tree. Explain and preview take a scope, so a PR is explained under the criteria its repository uses.
- **A fact is deprecated** (the catalogue never removes a fact silently): criteria that use it keep working and the editor marks it.
- **A criterion reads a setting that does not resolve** (`{ setting: "directory.myTeams" }` with no teams yet): the condition is unknown, like a missing fact.
- **The pack is larger or deeper than the limits**: refused as a whole with the limit named; nothing is added.
- **A duplicate id on import**: the incoming criterion is rejected and listed, never merged into an existing one.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: One criteria engine MUST evaluate every rule-driven grouping: queue views, urgency criteria for Critical (F03), auto-review triggers (F10), risk tiers and agent detectors (F04), the fast path, and bulk pre-filters (F08). Code no longer hard-codes their membership.
- **FR-002**: Facts MUST be a typed, documented catalogue (type, description, owner section, origin, stratum, platform support); adding a fact is the code extension point and combining facts is configuration.
- **FR-003**: A criterion MUST be data: id, name, description, group, `all`/`any`/`not` of conditions (`fact`, operator, value), on or off, version; stored as a setting and resolved through the scope cascade (a repo can override the fast-path paths).
- **FR-004**: Every save MUST make a new version with who and when; any version MUST be restorable; changes MUST go to the Activity log.
- **FR-005**: The engine MUST return, for any PR and criterion, each condition with the fact's value and pass or fail; the view header's criteria link and the card's reason popover use the same explanation.
- **FR-006**: Settings → Views and criteria MUST list criteria by group (My queue, Attention, Custom, Built in) and offer an editor with fact, operator and value pickers, a live preview over current PRs, "New view from this one", Save as next version, History, and Export and Import rule pack.
- **FR-007**: Built-in views that come from the platform (Waiting on me, Replies waiting on me, My teams, My PRs needing action) MUST be listed and locked: they are platform facts, not policy.
- **FR-008**: Safety floors MUST be code, applied after every criterion (`result = user AND floor`), and shown locked in the editor: AI findings can only remove a PR from the fast path or bulk eligibility and never set the risk tier; bulk approve keeps its hard limits; no criterion approves, merges, posts or changes anything on a platform.
- **FR-009**: A rule pack MUST be a versioned JSON file of criteria; import MUST validate every condition against the fact catalogue and the floors, reject unknown facts and operators and list them, and add the rest.
- **FR-010**: Criteria MUST compile once per version, and evaluating all criteria over 500 PRs after a sync MUST take under 50 ms.
- **FR-011**: Logic MUST be three-valued: a missing fact is `unknown`, a criterion matches only on `true`, and the explanation names the unknown fact.
- **FR-012**: A change MUST reach every reader (queue views and counts, Focus filters, notifications) without a restart, through one change event and the live channel.
- **FR-013**: A criterion that defines a fact (risk tier, fast path, agent detection) MUST use only facts from lower strata; a cycle MUST be rejected on save.
- **FR-014**: The content check MUST expose deterministic flags as the `content` fact family (install or postinstall scripts added or changed, lockfile change without a manifest change, new binaries, generated or vendored code, CI workflow or permission changes, secrets-like strings), each with a code, a short reason and the file, and with no AI input.
- **FR-015**: A criterion MUST never store or echo a credential, and PR text MUST reach a criterion only through literal `containsAny` matching.

### Key Entities

- **Criterion**: the data a rule is written in: `{schemaVersion, id, kind, version, label, description?, group?, enabled, on?, params?, when, then?}`. Nine kinds; each kind's `then` is closed. See [data-model.md](data-model.md).
- **Fact**: a named, typed, documented value about a PR (or source, or event) with an origin, a stratum, an owner section and platform support. The catalogue is versioned (`FACT_CATALOG_VERSION`).
- **Criterion version**: one saved state of a criterion at one scope, with who, when and why (`save`, `restore`, `import`, `reset`, `delete`). History survives deletion.
- **Trace**: the explanation of one criterion for one PR: each condition, the fact's value and pass, fail or unknown, and any floor that decided.
- **Floor**: a rule in code applied after criteria of a guarded kind; listed locked in the editor.
- **Rule pack**: a versioned JSON file `{packVersion, schemaVersion, facts, criteria}`; the built-in pack is `packs/builtin.json`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-F17-1** Changing the fast-path definition for a client takes under 5 minutes and no release.
- **SC-F17-2** Every PR in a rule-driven view can explain its membership in one click.

## Platform notes *(when GitHub and Azure DevOps differ)*

| | GitHub | Azure DevOps |
|---|---|---|
| Required checks (`checks.required`) | required status checks from branch protection or rulesets | build validation and status policies |
| Approvals required (`approvals.required`, `approvals.remaining`) | required approving reviews from branch protection | minimum reviewer policy and required reviewers |
| Team of a PR or author (`author.team`) | teams the credential can read (`read:org`) | groups the credential can read |
| Merge conflicts, draft | `mergeable_state`, `draft` | `mergeStatus`, `isDraft` |
| Linked work item (`workItem.*`) | closing issue references | linked work items (a fact GitHub mostly lacks: `unknown` there) |
| Content check blobs | file contents at the base and head commits | file contents at the iteration commits |

A fact one platform lacks is marked so in the catalogue (`platforms`) and is `unknown` for that platform's PRs. Each fact's value is the same shape on both platforms; the connectors do the normalising (F01).

## Backlog *(mandatory)*

| Issue | Slice | Milestone | ACs |
|---|---|---|---|
| #119 | Criteria engine: fact catalogue, evaluator, explanations and safety floors | M1 | AC-F17-2.1, AC-F17-4.1, AC-F17-4.2, AC-F17-4.3, AC-F17-5.3 |
| #120 | Built-in views as data: fast path, attention views, urgency criteria and auto-review triggers | M1 | AC-F17-1.1, AC-F17-1.2 |
| #153 | Content check as a fact provider | M1 | AC-F17-2.1, AC-F17-4.1 |
| #121 | Settings → Views and criteria: editor, live preview, versions | M2 | AC-F17-1.1, AC-F17-1.3, AC-F17-2.2, AC-F17-3.1, AC-F17-3.2 |
| #122 | Rule packs: export, import and validation | M4 | AC-F17-5.1, AC-F17-5.2 |

#119 carries the label `blocked` for #104, which is closed; the label looks stale (a question below). The tasks are in [tasks.md](tasks.md); the new slices they need are listed there.

## Out of scope

- **Simulate over the last 30 days** (the replay path in the research note): not in the epic's ACs and the replay path does not exist. It is a later extension of the preview.
- **Sharing packs through a hosted service** (the epic's out of scope for #122): packs are files.
- **A scripting language, regular expressions or free-text matching** in criteria: unbounded evaluation and a larger attack surface (ADR-0014).
- **Roles and permissions** ("admin" is the user in a local-first app): the principal seam is the hosted future's.
- **The Focus screen, the notification channels and bulk approve's own UI**: they consume criteria and are F03, F15 and F08. F17 proves the engine side of each (see questions 4 and 5).
- **The generic Settings screen, scope tree and override UI**: F11. F17's panel is registered in it through `settingsPanels`.
- **The `ranking` signals** and the Focus reasons: they stay code (ADR-0014); only `ranking-flag` criteria add points.

## Assumptions

- The settings registry supports a `merge-by-id` collection key and the scope tree resolves it (built in F00 and used by the holidays setting); `criteria` is registered as one such key with the built-in pack as its default.
- Facts are computed before evaluation (providers run once per PR snapshot); "evaluation finishes in under 50 ms" is the engine's time over loaded snapshots, not the providers'.
- The change-event log, the live channel and the Activity recorder exist (F01, F13) and carry the `criteria` entry already.
- The fixture queue (50 PRs across both platforms) stays the queue's data in development and e2e until F02's real read path lands; the engine reads whatever PR facts the queue port gives it.
- "A 2020-era laptop" is covered by a benchmark with headroom on CI hardware (see the plan's risk table): the build fails above a ceiling set well under 50 ms, not at 50 ms.

## Open questions *(new; none changes an AC id or wording)*

Each has a default the plan follows. The owner answers on the planning PR.

1. **Fast path today versus the pack.** F02's code says fast path = low risk, green checks, no conflict and under 300 changed lines. The built-in pack's `fastpath.default` says low risk, passing required checks and every file docs, test or lockfile (no line limit, no conflict test). The walkthrough hint matches the pack. *Default*: the pack's rule wins, with the line cap and the no-conflict test added to the pack as conditions (pack version 2) so a large or conflicted docs PR stays out, and the fixture gets file kinds. F02's `views.test.ts` expectations change in the same task.
2. **Where fact definitions live.** ADR-0014 says providers live in the owning sections. A pack can only be validated against a catalogue that exists before the provider does (F04, F05, F08 and F09 own most facts and are unbuilt). *Default*: one catalogue file in `criteria` defines every fact (the F00 pack reads 43), each naming its owner section; a provider declares which ids it fills and a contract test ties each declaration to its catalogue entry. A fact no provider fills yet is `unknown` and marked "not available yet" in the editor.
3. **What is stored about evaluation.** ADR-0014 and `docs/architecture.md` name a materialised `criteria_result` table. The edge case "matches nothing for 30 days" needs only a last-matched time per criterion. *Default*: v0.1 evaluates in memory on read and after a sync and keeps one small `criterion_seen` table (first evaluated, last matched); `criteria_result` is built when the first worker-side consumer (F03, F10 or F15) needs results without a snapshot, and the architecture row is amended then.
4. **Focus filters and notifications in AC-F17-1.1 and AC-F17-3.1.** Focus (F03) and notifications (F15) are unbuilt. *Default*: F17 proves the queue's views, counts and the Activity entry, and publishes the one change event and a `views` read that Focus will subscribe to; F03 and F15 each carry an AC-tagged proof that they use the new version when they land. F17's `ac-proof.json` declares 1.1 and 3.1 proven on the queue and says so.
5. **AC-F17-4.3 and bulk approve.** Bulk approve is F08. *Default*: F17 builds the bulk floor and proves it at the engine and API level (a medium-risk and an agent-authored PR stay out, with the reason); F08's UI shows the reason and keeps the five-per-batch limit in its own code path.
6. **Overrides below Global.** ADR-0014 leaves "may a lower scope replace `when` entirely" to owner decision 14. AC-F17-1.2 is a repo override of the fast-path *paths*. *Default*: at Global anything can change (that is a replace of the item); below Global a scope overrides `enabled` and `params` only in v0.1, and replacing `when` there is an Advanced option after M4.
7. **Content check: manifest blobs.** Detecting a new install script or a lockfile change without a manifest change needs the manifest's contents at base and head, which are not in the cache. *Default*: fetch only manifest, lockfile and CI-config blobs through the connector's `getFileContent`, by blob id, once per head commit, within the sync budget and cached; a failure leaves the `content.*` facts `unknown`, never `false`.
8. **The `blocked` label on #119.** #104 is closed. The owner removes the label (an agent does not edit issues).

## Not in the epic, listed so they are not lost

- The quoted performance clause "2020-era laptop" has no CI equivalent; the plan's benchmark and risk row say how it is held.
- The epic's Behaviour names "bulk-eligibility pre-filters (F08)" and "auto-review triggers (F10)" as consumers; F17 gives them the engine and the built-in criteria, and F08 and F10 route their code through it.
