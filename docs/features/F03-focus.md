# F03 Focus

**Epic:** [#4](https://github.com/wdonaldson/pr-review-dash/issues/4)

- Milestone: M1 (owner, mention, your PRs), M3 (raised by auto-review)
- Status: Specified
- Prototype: Focus tab (the default)

## Problem

Most reviewers don't need a full triage queue. They need to know the few things that are theirs right now, and to finish each one in one or two clicks.

## User stories

- As a reviewer, I open the app and see only the PRs that need me, with the reason for each.
- As a code owner, I see every PR that touches paths I own, even when nobody requested me directly.
- As anyone, I see where someone @mentioned me and can reply without opening the PR.
- As an author, I see what my own PRs need from me: replies, failing checks, conflicts, or that they are ready to merge.
- As a reviewer, I see PRs my auto-review raised, with the top finding.

## Behaviour

A PR is in Focus if any of these is true. A card shows every reason that applies.

| Reason | Rule | Card shows | Actions |
|---|---|---|---|
| **Raised by auto-review** | The latest agent run for the PR is marked raised under the scope's raise threshold ([F10](F10-auto-review-rules.md)) | The top finding by severity, with file:line, model and age; "+N more" | Review with findings, Approve (if allowed), Snooze, Open in source |
| **You own these paths** | GitHub: the user, or a team they belong to, matches a CODEOWNERS rule for a changed file. ADO: a required-reviewer branch policy for a changed path includes the user or their group. | The rule, the path pattern, "via" (team or group) and the number of owned files | Review, Approve (if allowed), Snooze, Open in source |
| **You were mentioned** | `@user` (or a team the user is in) appears in the description or a comment the user hasn't replied to since | The comment, its author, age and location | Reply inline, Review, Snooze, Open in source |
| **Your PR needs you** | The user is the author and at least one of these holds: replies are waiting on them; checks are failing; there's a merge conflict; changes were requested; it's ready to merge; or it has waited past the SLA with no review | Each need as a pill, and up to two waiting comments | Reply to threads, Merge / Complete (when ready) or Auto-merge / Auto-complete, Re-run failed checks, Nudge reviewers, Open in source |

- PRs by others come first, sorted by score; then a **Your PRs** section.

### Immediate action required

A red bar above the four tiles lists what is on fire right now. A PR (or a system problem) is in the bar while it meets any criterion that is switched on, and leaves as soon as it doesn't, so the list changes through the day. Criteria, thresholds and urgency are set in **Settings → Focus and urgency**, globally or per scope ([F11](F11-settings-and-scopes.md)).

| Criterion | Default | Urgency | Threshold |
|---|---|---|---|
| Linked to an incident or a P1 / Sev 1–2 work item | on | Now | the work item priority, or an incident tag |
| Targets a release or hotfix branch | on | Now | branch globs, default `release/*, hotfix/*` |
| High-severity AI finding on a high-risk PR | on | Now | |
| Blocks other PRs (base of a stack, or named as a dependency) | on | Today | at least N blocked PRs, default 1 |
| Access about to break (PAT or key expiring) for a source with PRs that need you | on | Today | days before expiry, default 14 |
| Waiting on you longer than a threshold | on | Soon | 1, 2, 3 or 5 days, default 2 (business days in the real app) |
| Review re-requested or nudged twice | on | Soon | |
| Your required approval is the last one needed (PRs needing two or more approvals) | on | Soon | |
| Your approved PR is blocked by a conflict or failing checks | on | Soon | |
| Unowned agent PR about to auto-close | off | Soon | hours before close |

More options to consider:
- a check failing on `main` that your PR caused;
- a security fix (Dependabot or Defender alert) waiting on you;
- a PR on a customer-escalated work item;
- a deployment freeze starting soon with your PR not merged;
- SLA breach for your team as a whole.

Behaviour:
- Items sort by urgency (Now, Today, Soon), then score.
- The bar shows N at a time (default 3) and rotates through the rest every few seconds (default 8). It pauses while the pointer is over it, and has ‹ › paging.
- Each row shows the reasons as red chips, platform, repo, number and age, with one primary action (Review now, Open, Renew PAT), Open in source, and "1h" to hide it for an hour. A hidden item comes back if it is still urgent.
- An optional desktop notification fires when a new Now-level item appears.
- If more than about 5 items meet the criteria most of the time, the criteria are too loose. Settings shows the current count to help tune them.
- Tiles at the top count each reason and filter by it (`1`–`4`). `enter` opens the top PR.
- **Handled this session**: approved, snoozed, replied, merged or requested changes, each with Undo. A snooze returns the PR after 4 hours, or sooner if something new needs the user.
- A PR leaves Focus as soon as no reason applies (for example, the mention was answered).
- Approve on a card follows the same rules as Full queue: low risk, green checks, no open AI findings, not your own PR.

## Acceptance criteria

- [ ] With fixture data, each of the four reasons puts the right PRs in Focus, and no PR appears without a reason.
- [ ] CODEOWNERS matching follows GitHub's rules (last match wins, team membership resolved). ADO required-reviewer policies match by path filter and resolve group membership.
- [ ] Replying to a mention from the card posts the reply to the right thread and removes the mention reason.
- [ ] Your PRs show their needs correctly for: replies waiting, failing checks, conflict, ready to merge, and no review past the SLA.
- [ ] Merge from a card is offered only when the platform says the PR can merge. Otherwise Auto-merge / Auto-complete is offered.
- [ ] Snooze hides a PR for 4 hours and brings it back early on a new comment, push or mention.
- [ ] The Focus count in the top nav matches the cards.
- [ ] Each Immediate-action criterion adds exactly the fixture PRs that meet it and drops them as soon as they stop meeting it.
- [ ] Thresholds and on/off resolve through the scope cascade (for example, a shorter wait threshold for one project).
- [ ] The bar rotates, pauses on hover, pages with ‹ ›, and "1h" hides an item for an hour.
- [ ] An expiring credential with dependent PRs appears as a system item linking to Settings → Credentials for that scope.

## Out of scope

Notifications and digest are [F15](F15-notifications.md).

## Open questions

- Should "requested by name" (without code ownership) also count as a Focus reason? Proposed: yes, as "Review requested", in M1. Owner to confirm.
