**Feature F05** · Merge readiness and PR actions · **Milestones:** M1 (readiness, Open in source), M2 (actions) · **Priority:** P0

> **This epic is the source of truth for the feature's scope.** Its sub-issues are the outstanding work. Build it with spec-kit: `/speckit-github-pull 6` ([how](https://github.com/wdonaldson/side-car/blob/main/docs/development-model.md#from-epic-to-code-spec-kit)). Change scope here first; acceptance-criterion IDs never change meaning.

## Problem

Reviewers waste clicks finding out whether a PR can merge and what blocks it. Simple actions should never need the native UI, but the native UI must always be one click away.

## User stories

- **US1 (P1)** As a reviewer, I see at a glance whether a PR can merge and what blocks it.
- **US2 (P1)** As a reviewer, I approve, request changes, turn on merge-when-ready, snooze or reassign from the action column, and I'm told before anything public happens.
- **US3 (P1)** As anyone, I can always open the PR in GitHub or Azure DevOps.

## Visuals

From the [walkthrough](https://github.com/wdonaldson/side-car/blob/main/docs/learn/README.md) (sample data). Each caption ends with the deep link to open in `docs/learn/review-queue.html`. Re-take with `scripts/shoot-visuals.sh docs/visuals/F05-merge-readiness-and-actions`. The acceptance criteria win where a picture differs.

<table>
<tr><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F05-merge-readiness-and-actions/action-column.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F05-merge-readiness-and-actions/action-column.png" width="420"></a><br><sub>The action column: Open in source, merge readiness checklist and actions<br><code>#tab=queue&sel=4</code></sub></td><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F05-merge-readiness-and-actions/approve-blocked.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F05-merge-readiness-and-actions/approve-blocked.png" width="420"></a><br><sub>Approve disabled with what is left ("view every changed file first")<br><code>#review=2&at=text:Submit</code></sub></td></tr>
<tr><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F05-merge-readiness-and-actions/approve-confirm.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F05-merge-readiness-and-actions/approve-confirm.png" width="420"></a><br><sub>Confirm before posting: what happens, who sees it, can it be undone<br><code>#review=2&viewall=1&modal=approve</code></sub></td></tr>
</table>

## Behaviour

- **Readiness**: a checklist from platform data. Required checks come from branch protection or rulesets (GitHub) and from build policies (ADO), shown apart from optional ones. Approvals are counted against the requirement (rulesets, or ADO's minimum reviewers and required reviewers). Unresolved threads, conflicts, accountable human and work item link complete the list.
- **Open in GitHub / Azure DevOps ↗** appears everywhere a PR is shown: the action column header, the review header, the review box, every Focus card, and as ↗ on each queue row. It opens a new tab and never navigates the app away.
> **Foundations** ([README](https://github.com/wdonaldson/side-car/blob/main/README.md#foundations)): an approval means a person read the change, and AI is advisory. Every rule below follows from them.
- **Actions** in the action column:
  - Review (opens [F06](https://github.com/wdonaldson/side-car/issues/7));
  - Approve, only after **every changed file has been viewed** (at any risk tier), with green required checks, and never on your own PR. Otherwise it is disabled and says what is left ("view every changed file first (1 of 3 viewed)");
  - Request changes;
  - Merge when ready (GitHub auto-merge, ADO auto-complete);
  - Snooze;
  - Reassign or Assign owner.
- **Public actions confirm first.** Votes, merges, auto-merge, nudges, reviewer changes and posted AI findings open a confirmation that says what happens, who sees it, and whether it can be undone (`↵` sends, `esc` cancels). Comments and replies show a one-line note under the editor instead.
- An approval records the head commit it was given on. If the author pushes afterwards, the PR shows that your approval predates the new commits.
- The action column stays short. Agent details are reduced to a status line and links into Settings ([F09](https://github.com/wdonaldson/side-car/issues/10)).

## Acceptance criteria

### US1 Readiness
- [ ] **AC-F05-1.1** **Given** every fixture PR on both platforms, **when** the readiness checklist renders, **then** it matches the platform's own merge box: required versus optional checks, approvals against the requirement, unresolved threads, conflicts, accountable human, work item.

### US2 Actions
- [ ] **AC-F05-2.1** **Given** a PR with unviewed files, **when** the action column renders, **then** Approve is disabled and says what is left ("view every changed file first (1 of 3 viewed)").
- [ ] **AC-F05-2.2** **Given** each other blocked case (own PR, accountable owner, required checks not green), **when** the column renders, **then** Approve is disabled with that reason.
- [ ] **AC-F05-2.3** **Given** any public action (vote, merge, auto-merge, nudge, reviewer change, posted finding), **when** the user triggers it, **then** a confirmation says what happens, who sees it and whether it can be undone; `↵` sends and `esc` sends nothing.
- [ ] **AC-F05-2.4** **Given** Merge when ready, **when** confirmed, **then** GitHub auto-merge or ADO auto-complete is set and shown on the PR.
- [ ] **AC-F05-2.5** **Given** the user approved at commit A, **when** the author pushes commit B, **then** the PR shows that the approval predates the new commits.
- [ ] **AC-F05-2.6** **Given** any action, **when** the platform responds, **then** the UI reflects the response, including errors, and nothing posts without a click.

### US3 Open in source
- [ ] **AC-F05-3.1** **Given** the action column header, review header, review box, every Focus card and every queue row, **when** each renders, **then** Open in GitHub / Azure DevOps is present and opens the right URL in a new tab.

## Edge cases

- Branch protection changes while the PR is open: readiness updates on the next sync.
- A merge fails on the platform (race with another merge): the error is shown and the PR stays in the list.

## Success measures

- **SC-F05-1** Zero posts without a recorded user action id (audited in tests).

## Out of scope

Bulk versions of these actions are [F08](https://github.com/wdonaldson/side-car/issues/9).

## Slices

The sub-issues of this epic deliver it; each names the acceptance criteria it covers. The owner closes the epic when every sub-issue is closed and converge reports Converged.

## Execution (spec-kit)

<!-- speckit:execution:start -->
Not pulled yet.
<!-- speckit:execution:end -->

