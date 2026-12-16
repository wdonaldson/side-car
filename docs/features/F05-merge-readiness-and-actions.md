# F05 Merge readiness and PR actions

**Epic:** [#6](https://github.com/wdonaldson/pr-review-dash/issues/6)

- Milestone: M1 (readiness, Open in source), M2 (actions)
- Status: Specified
- Prototype: action column in Full queue; Merge readiness section

## Problem

Reviewers waste clicks finding out whether a PR can merge and what blocks it. Simple actions should never need the native UI, but the native UI must always be one click away.

## User stories

- As a reviewer, I see at a glance: required versus optional checks, approvals against what's required, unresolved threads, conflicts, accountable human, and linked work item.
- As a reviewer, I approve, request changes, turn on merge-when-ready, snooze or reassign from the action column.
- As anyone, I can always open the PR in GitHub or Azure DevOps.

## Behaviour

- **Readiness**: a checklist from platform data. Required checks come from branch protection or rulesets (GitHub) and from build policies (ADO), shown apart from optional ones. Approvals are counted against the requirement (rulesets, or ADO's minimum reviewers and required reviewers). Unresolved threads, conflicts, accountable human and work item link complete the list.
- **Open in GitHub / Azure DevOps ↗** appears everywhere a PR is shown: the action column header, the review header, the review box, every Focus card, and as ↗ on each queue row. It opens a new tab and never navigates the app away.
- **Actions** in the action column:
  - Review (opens [F06](F06-in-app-review.md));
  - Approve, only when allowed: not your own PR, low risk, green checks, no open AI findings; otherwise the reason is shown;
  - Request changes;
  - Merge when ready (GitHub auto-merge, ADO auto-complete);
  - Snooze;
  - Reassign or Assign owner.
- The action column stays short. Agent details are reduced to a status line and links into Settings ([F09](F09-agentic-review.md)).

## Acceptance criteria

- [ ] Readiness matches the platform's own merge box for every fixture PR on both platforms.
- [ ] Open in source is present in every place listed above and opens the right URL for both platforms.
- [ ] Approve is disabled with a reason in each blocked case.
- [ ] Merge when ready sets auto-merge (GitHub) or auto-complete (ADO) and shows it on the PR.
- [ ] Every action posts only on a click, and reflects the platform's response.

## Out of scope

Bulk versions of these actions are [F08](F08-bulk-actions.md).
