---
name: prdash-specs
description: Use when writing or refining a feature epic, an issue or a spec for side-car; pulling a feature into specs/ with spec-kit; running /speckit-* commands; or deciding whether an issue is agent-ready.
---

# Epics, issues and specs

**The GitHub project is the source of truth for scope and outstanding work. Code is built through spec-kit. Every loop closes in GitHub.** Read [the constitution](../../.specify/memory/constitution.md) (principle III) and [the flow](../../docs/development-model.md#from-epic-to-code-spec-kit).

## Epics (the feature definition)

One per feature (`F00`–`Fnn`), labelled `type:epic`, `area:*`, with its milestone. The body has these sections, in this order:

- a header: feature ID, milestones, priority, and the "source of truth" note with `/speckit-github-pull <n>`;
- Problem; User stories (`US1 (P1)`…);
- **Visuals**: screenshots from the walkthrough in `docs/visuals/<Fnn-feature>/`, each with a caption and its deep link. Add a shot to `shots.tsv` and run `scripts/shoot-visuals.sh docs/visuals/<Fnn-feature>`; extend the walkthrough's deep links (`#tab`, `#view`, `#review`, `#sel`, `#ff`, `#at=text:…`) if a view can't be reached;
- Behaviour;
- **Acceptance criteria**: grouped by user story, each `AC-Fnn-<story>.<n>` in Given/When/Then form, each provable by a test or a screenshot. IDs are permanent: retire an ID, never repurpose it;
- Edge cases; Platform notes (whenever GitHub and Azure DevOps differ; name the exact concepts, for example "ADO branch policy: required reviewers"); Success measures (`SC-Fnn-n`); Out of scope; Open questions;
- Slices; and the **Execution** block between `<!-- speckit:execution:start/end -->`, written only by `/speckit-github-sync`.

Never close an epic from a PR. The owner closes it when every sub-issue is closed and converge reports Converged.

## Issues (the outstanding work)

Sub-issues of their epic. Title: an imperative summary a user would recognise. The body uses the feature or task template and is **agent-ready** when it has all of:

1. `Epic:` and `Spec:` with the AC IDs it delivers;
2. acceptance criteria as a checklist, each testable;
3. out of scope;
4. a test plan (which tests, which fixtures);
5. the evidence the PR must show;
6. dependencies as `Blocked by #N`, and no open `needs-decision`.

An issue with an open dependency also gets `blocked`. Ready to pick = `agent-ready` and not `blocked`. Size it so one PR closes it, M or smaller. Shared contracts (schema, extension-point interfaces, settings keys) get their own issue that features are blocked by. Bugs are `type:bug` sub-issues naming the failed AC ID.

## Specs (`specs/<NNN-feature>/`, spec-kit)

- Created only by `/speckit-github-pull <epic>` (folder number = feature number). The `github/` snapshot is never edited by hand.
- `spec.md` follows `.specify/templates/overrides/spec-template.md`: Source, Constitution check, Visuals, user stories with the epic's AC IDs, requirements, Platform notes, Backlog, Out of scope.
- Then `/speckit-clarify` → spec gate (PO approves) → `/speckit-plan` (must pass the constitution check) → plan gate (PO approves) → `/speckit-tasks` → `/speckit-analyze` (no CRITICAL findings) → `/speckit-implement` → `/speckit-converge`, repeating implement and converge until converge reports Converged. A feature is not done until then. No feature code before its tasks are synced; every feature PR names its task id (`T###`) and issue. `/speckit-github-sync` runs after tasks, implement and converge: tasks become sub-issues, bugs are filed, the board and the epic's Execution block are updated.
- A PR that changes behaviour updates `spec.md` in the same PR. A change of scope goes to the epic first.
- Status: Draft → Specified → In progress → Shipped (vX.Y).

## Milestones

M0 Foundations (F00 first), M1 v0.1, M2 v0.2, M4 v0.4, Phase 2 (agentic review, team health and pilot; formerly M3 and M5, now closed), plus no milestone for Later. Priority (P0/P1/P2) and size are board fields, not labels.
