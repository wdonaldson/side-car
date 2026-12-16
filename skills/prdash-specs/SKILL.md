---
name: prdash-specs
description: Use when writing or refining a feature spec in docs/features, creating or splitting an epic or issue for pr-review-dash, or deciding whether an issue is agent-ready.
---

# Specs, epics and issues

## Specs (`docs/features/Fnn-name.md`)

- One spec per feature area. It describes behaviour, not implementation.
- Sections:
  - a header: milestone, status, prototype reference;
  - Problem;
  - User stories;
  - Behaviour;
  - Acceptance criteria, as a checklist of things a test or a screenshot can prove;
  - Platform notes, whenever GitHub and Azure DevOps differ;
  - Out of scope;
  - Open questions.
- Write for a reader who hasn't seen the prototype. Name the exact GitHub and ADO concepts (for example "ADO branch policy: required reviewers", not "owners").
- Status: Draft → Specified → In progress → Shipped (vX.Y).
- New spec? Add it to `docs/features/README.md`, create its epic, and link both ways.

## Epics

One per spec, labelled `type:epic` plus its `area:*`. The body holds a one-paragraph goal, a link to the spec, and its milestones. The features and tasks are **sub-issues**. Never close an epic from a PR; the owner closes it when the spec is Shipped.

## Issues (features and tasks)

Title: an imperative summary a user would recognise ("Focus: show your own PRs that need action"). The body uses the feature or task template. An issue is **agent-ready** when it has all of:

1. `Spec:` a link to the spec section;
2. acceptance criteria as a checklist, each testable;
3. out of scope;
4. a test plan (which tests, which fixtures);
5. the evidence the PR must show;
6. dependencies listed as `Blocked by #N`, and no open `needs-decision`.

An issue with an open dependency also gets `blocked`. Remove it when the last dependency closes. Ready to pick = `agent-ready` and not `blocked`.

Size it so one PR closes it, M or smaller. Split anything L or XL into sub-issues. Shared contracts (schema, connector interface, settings keys) get their own issue that the features are blocked by.

## Milestones

M0 Foundations, M1 v0.1, M2 v0.2, M3 v0.3, M4 v0.4, M5 v0.5, plus no milestone for Later. Priority (P0/P1/P2) and size are board fields, not labels.
