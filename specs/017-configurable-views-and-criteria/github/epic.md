**Feature F17** · Configurable views and criteria · **Milestones:** M1 (engine and built-in views as data), M2 (editor, preview), M4 (custom views, rule packs) · **Priority:** P1

> **This epic is the source of truth for the feature's scope.** Its sub-issues are the outstanding work. Build it with spec-kit: `/speckit-github-pull 118` ([how](https://github.com/wdonaldson/side-car/blob/main/docs/development-model.md#from-epic-to-code-spec-kit)). Change scope here first; acceptance-criterion IDs never change meaning.

## Problem

Which PRs count as "Low-risk fast path", "Past p75 wait", "Over size budget" or "Ready to merge" is a policy decision that differs by team and client and changes over time. If those rules live in code, every change is a release, teams can't tune them, and nobody can see why a PR landed in a view. The same is true of urgency criteria (Critical), auto-review triggers and bulk-approve pre-filters.

## User stories

- **US1 (P1)** As an admin, I see and change the rules behind each view in Settings, without a code change or a release.
- **US2 (P1)** As a reviewer, I can see why a PR is in a view: which conditions it met, with the values.
- **US3 (P1)** As a lead, I create a new view by copying one and changing its conditions (for example "Infra changes waiting over 4 hours").
- **US4 (P1)** As a security-minded owner, no rule I write can weaken a safety floor: AI output can't put a PR on the fast path, and no rule can approve, merge or post.
- **US5 (P2)** As a consultant, I export a client's views as a rule pack and import it on another machine, and repo or project overrides work through the scope cascade.

## Visuals

From the [walkthrough](https://github.com/wdonaldson/side-car/blob/main/docs/learn/README.md) (sample data). Each caption ends with the deep link to open in `docs/learn/review-queue.html`. Re-take with `scripts/shoot-visuals.sh docs/visuals/F17-criteria`. The acceptance criteria win where a picture differs.

<table>
<tr><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F17-criteria/criteria-editor.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F17-criteria/criteria-editor.png" width="420"></a><br><sub>Settings → Views and criteria: the fast path as rules over PR facts, safety floors, and a live preview of why each PR matches<br><code>#tab=settings&scope=global&stab=criteria&crit=fast</code></sub></td><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F17-criteria/queue-criteria-link.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F17-criteria/queue-criteria-link.png" width="420"></a><br><sub>Every rule-driven view links to its criteria and version<br><code>#tab=queue&view=fast</code></sub></td></tr>
<tr><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F17-criteria/criteria-attention.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F17-criteria/criteria-attention.png" width="420"></a><br><sub>An attention view with "any" matching: size or file count<br><code>#tab=settings&scope=global&stab=criteria&crit=big</code></sub></td></tr>
</table>

## Behaviour

- **One criteria engine** evaluates every rule-driven grouping: queue views (fast path, attention views, custom views), urgency criteria for Critical (F03), auto-review triggers (F10) and bulk-eligibility pre-filters (F08). Code no longer hard-codes their membership.
- **Facts** are the vocabulary: a typed, documented catalogue (changed paths, lines, files, required checks, risk tier from path rules, author type, accountable owner, wait vs team p75, approvals met, conflicts, content-check flags, platform, repository, labels, target branch, work item, draft, age…). Each fact has a type (number, enum, globs, boolean, presence), a description and an owner section. **Adding a fact is the code extension point** (F00); combining facts is configuration.
- **A criterion** is data: id, name, description, group, `all`/`any` of conditions (`fact`, operator, value), on/off, version. Stored as a setting, so it resolves through the scope cascade (a repo can override the fast-path paths). Every save makes a new version, with who and when; any version can be restored. Changes go to the Activity log.
- **Explain**: for any PR and criterion, the engine returns each condition, the fact's value and pass/fail. The view header links to its criteria and version; the reason popover on cards uses the same explanation.
- **Settings → Views and criteria**: list by group (My queue, Attention, Custom, Built in), editor with fact, operator and value pickers, a live preview over current PRs showing which conditions each PR meets, "New view from this one", Save as next version, History, Export and Import rule pack.
- **Built-in views** that come from the platform (Waiting on me, Replies waiting on me, My teams, My PRs needing action) are listed but locked: they are platform facts, not policy.
- **Safety floors** are code, applied after every criterion and shown, locked, in the editor:
  - AI findings can only remove a PR from the fast path or bulk eligibility, never add one; AI never sets the risk tier.
  - Bulk approve keeps its hard limits (human-authored, low risk, every file viewed, at most 5) whatever a pre-filter says.
  - No criterion approves, merges, posts or changes anything on the platform; criteria only group, rank and notify.
- **Rule packs**: a versioned JSON file of criteria. Import validates every condition against the fact catalogue and the floors; unknown facts or operators are rejected and listed.
- **Performance**: criteria compile once per version; evaluating all criteria over 500 PRs after a sync takes under 50 ms.

## Acceptance criteria

### US1 Rules in Settings
- [ ] **AC-F17-1.1** **Given** Settings → Views and criteria, **when** an admin changes a condition and saves, **then** the view's members, its count, Focus filters and notifications use the new version without a restart, and the change is in the Activity log.
- [ ] **AC-F17-1.2** **Given** a repo-level override of the fast-path paths, **when** PRs from that repo are evaluated, **then** the override applies to them only and the Settings tree shows the override count.
- [ ] **AC-F17-1.3** **Given** a criterion's history, **when** the admin restores an earlier version, **then** it becomes the new latest version.

### US2 Why it matched
- [ ] **AC-F17-2.1** **Given** a PR in a rule-driven view, **when** the user opens the card's reason popover or the view's criteria link, **then** each condition is shown with the PR's value and pass or fail.
- [ ] **AC-F17-2.2** **Given** the editor, **when** a condition changes, **then** the preview updates over current PRs before saving, showing which PRs would join or leave.

### US3 New views
- [ ] **AC-F17-3.1** **Given** any criterion, **when** the admin chooses "New view from this one", names it and saves, **then** it appears in the Full queue under Custom with a count, and can be used as a Focus filter.
- [ ] **AC-F17-3.2** **Given** a custom view, **when** it is turned off or deleted, **then** it disappears from the queue and Focus, and its history is kept.

### US4 Floors
- [ ] **AC-F17-4.1** **Given** a criterion that uses AI findings to add PRs to the fast path or bulk eligibility, **when** saved or imported, **then** it is rejected with the floor it breaks.
- [ ] **AC-F17-4.2** **Given** any criterion, **when** a PR matches, **then** nothing is posted, approved or merged; the floors are applied after the criterion and listed, locked, in the editor.
- [ ] **AC-F17-4.3** **Given** a bulk pre-filter that matches a medium-risk or agent-authored PR, **when** bulk approve is checked, **then** that PR is still refused with the reason.

### US5 Packs and scope
- [ ] **AC-F17-5.1** **Given** a set of criteria, **when** exported, **then** the rule pack holds them with versions and can be imported elsewhere to the same result.
- [ ] **AC-F17-5.2** **Given** a pack with unknown facts, operators or floor violations, **when** imported, **then** those criteria are rejected and listed, and the rest are added.
- [ ] **AC-F17-5.3** **Given** 500 PRs and every criterion on, **when** a sync completes, **then** evaluation finishes in under 50 ms on a 2020-era laptop.

## Edge cases

- A fact is missing for a PR (for example no team p75 yet): the condition is "unknown", the PR is not in the view, and the explanation says why.
- A criterion matches nothing for 30 days: the editor says so.
- Two criteria with the same name at different scopes: the nearer scope wins, as with every setting.

## Platform notes

Facts are normalized across GitHub and Azure DevOps by the connectors (F01): required checks are GitHub required status checks or Azure DevOps policies; approvals required come from branch protection or branch policies. A fact one platform lacks is marked so in the catalogue and is "unknown" for that platform's PRs.

## Success measures

- **SC-F17-1** Changing the fast-path definition for a client takes under 5 minutes and no release.
- **SC-F17-2** Every PR in a rule-driven view can explain its membership in one click.

## Out of scope

A scripting language in criteria; criteria that act (approve, merge, post); ranking weights (a later extension using the same facts).

## Open questions

- Should ranking weights become configurable on the same facts? Proposed: later, after the M1 ranking has data.
- Should non-admin users be able to create personal views? Proposed: yes, as personal criteria that live at their own scope.

## Slices

The sub-issues of this epic deliver it; each names the acceptance criteria it covers. The owner closes the epic when every sub-issue is closed and converge reports Converged.

## Execution (spec-kit)

<!-- speckit:execution:start -->
Not pulled yet.
<!-- speckit:execution:end -->

