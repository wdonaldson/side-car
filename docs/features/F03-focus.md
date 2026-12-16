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

> **Foundations** ([README](../../README.md#foundations)): an approval means a person read the change, and AI is advisory. Every rule below follows from them.

### Layout

Focus has two sections, in this order:
1. **Critical: immediate action required.** Every PR (and system problem) that meets an urgency criterion, as compact rows. See below.
2. **Other items that need you.** Everything else in Focus. Five large **reason blocks** sit above the list, one per reason, each with its count. Clicking a block (or pressing `1`–`5`) filters the list to that reason; clicking it again shows all. The blocks stay pinned at the top while the list scrolls. A PR shown under Critical is not repeated under Other, and the block counts cover Other only.

### Reasons

A PR is in Focus if any of these is true. A card shows every reason that applies.

| Reason | Rule | Card shows | Actions |
|---|---|---|---|
| **Review requested of you** | The platform lists the user (by name, or through a team or group) as a requested reviewer, and it is their turn | Who requested it and when | Review, Snooze, Not me, Open in source |
| **Raised by auto-review** | The latest agent run for the PR is marked raised under the scope's raise threshold ([F10](F10-auto-review-rules.md)) | The top finding by severity, labelled "AI suggestion, may be wrong", with file:line, model and age; "+N more" | Review with findings, Snooze, Not me, Open in source |
| **You own these paths** | GitHub: the user, or a team they belong to, matches a CODEOWNERS rule for a changed file. ADO: a required-reviewer branch policy for a changed path includes the user or their group. | The rule, the path pattern, "via" (team or group) and the number of owned files | Review, Snooze, Not me, Open in source |
| **You were mentioned** | `@user` (or a team the user is in) appears in the description or a comment the user hasn't replied to since | The comment, its author, age and location | Reply inline, Review, Snooze, Open in source |
| **Your PR needs you** | The user is the author and at least one of these holds: replies are waiting on them; checks are failing; there's a merge conflict; changes were requested; it's ready to merge; or it has waited past the SLA with no review | Each need as a pill, and up to two waiting comments | Reply to threads, Merge / Complete (when ready) or Auto-merge / Auto-complete, Re-run failed checks, Nudge reviewers, Open in source |

- PRs by others come first, sorted by score; then a **Your PRs** section.

### Immediate action required

The Critical section lists what is on fire right now. A PR (or a system problem) is in the bar while it meets any criterion that is switched on, and leaves as soon as it doesn't, so the list changes through the day. Criteria, thresholds and urgency are set in **Settings → Focus and urgency**, globally or per scope ([F11](F11-settings-and-scopes.md)).

| Criterion | Default | Urgency | Threshold |
|---|---|---|---|
| Linked to an incident or a P1 / Sev 1–2 work item | on | Now | the work item priority, or an incident tag |
| Targets a release or hotfix branch | on | Now | branch globs, default `release/*, hotfix/*` |
| High-severity AI finding on a high-risk PR | on | Now | |
| Blocks other PRs (base of a stack, or named as a dependency) | on | Today | at least N blocked PRs, default 1 |
| Access about to break (PAT or key expiring) for a source with PRs that need you | on | Today | days before expiry, default 14 |
| Waiting on you longer than a threshold | on | Soon | 1, 2, 3 or 5 days, default 3 (business days in the real app) |
| Review re-requested or nudged twice | off | Soon | |
| Your required approval is the last one needed (PRs needing two or more approvals) | off | Soon | |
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
- The section is **static**: no rotation, no animation. It changes only when an item starts or stops meeting a criterion. Every item is shown, because critical PRs are not repeated under Other; nothing may hide behind a fold. Above 5 items it warns that the criteria are too loose and links to them.
- Each row shows the reasons as red chips, platform, repo, number and age, with one primary action (Review now, Open, Renew PAT), Open in source, and "1h" to hide it for an hour. A hidden item comes back if it is still urgent.
- A desktop notification for new Now-level items is available but **off by default** ([F15](F15-notifications.md)).
- If more than about 5 items meet the criteria most of the time, the criteria are too loose. Settings shows the current count to help tune them.
- **Keyboard**: `j`/`k` move between cards, `enter` opens the selected one, `s` snoozes, `d` opens Not me, `esc` closes a menu. Same model as Full queue.
- **No Approve on cards.** Approving needs every file viewed ([F06](F06-in-app-review.md)), so a card offers Review instead.
- **Why is this here?** on every card: each reason in plain words (who requested it, which rule raised it and at what threshold, which ownership rule matched), any urgency criteria it meets, the top ranking signals, and a link to the scope its settings come from.
- **Snooze until an event**: until the author pushes, until checks pass, until someone replies to me, for 4 hours, or until tomorrow 9:00. Bot and pipeline comments never wake a snoozed PR. Undo appears in the confirmation toast; there is no "handled" list.
- **Not me**: hand the review to the lowest-load teammate on the owning team, decline it ("not my area"), ask someone to pair, or remind me to follow up. Each of these that changes the PR confirms what is posted and who sees it.
- **Review slots**: the header shows reviews in progress (a file viewed or a draft comment) against a personal cap (default 5). At the cap, new requests suggest a teammate.
- **Follow-ups you promised**: replies like "I'll look tomorrow", and anything added with "Remind me", listed with Open and Done.
- **Away mode**: from the avatar. While away, requests go to a named backup and nothing new counts against you; a banner shows it with "I'm back".
- A PR leaves Focus as soon as no reason applies (for example, the mention was answered).

## Acceptance criteria

- [ ] With fixture data, each of the five reasons puts the right PRs in Focus, and no PR appears without a reason.
- [ ] Focus cards have no Approve action.
- [ ] "Why is this here?" lists every reason, urgency hit and settings source for each fixture PR.
- [ ] Snooze until author push / checks pass / reply returns the PR on exactly that event, and not on bot or pipeline comments.
- [ ] Not me: hand-off, decline and ask-for-help confirm before posting and update the platform's reviewers correctly on both platforms.
- [ ] `j`/`k`/`enter`/`s`/`d` work in Focus.
- [ ] Away mode routes new requests to the backup and shows the banner.
- [ ] CODEOWNERS matching follows GitHub's rules (last match wins, team membership resolved). ADO required-reviewer policies match by path filter and resolve group membership.
- [ ] Replying to a mention from the card posts the reply to the right thread and removes the mention reason.
- [ ] Your PRs show their needs correctly for: replies waiting, failing checks, conflict, ready to merge, and no review past the SLA.
- [ ] Merge from a card is offered only when the platform says the PR can merge. Otherwise Auto-merge / Auto-complete is offered.
- [ ] The Focus count in the top nav matches the cards.
- [ ] Each Immediate-action criterion adds exactly the fixture PRs that meet it and drops them as soon as they stop meeting it.
- [ ] Thresholds and on/off resolve through the scope cascade (for example, a shorter wait threshold for one project).
- [ ] Critical shows every qualifying item, never rotates or animates, warns above 5, and "1h" hides an item for an hour.
- [ ] No PR appears in both Critical and Other; the reason blocks count and filter Other only, and stay pinned while scrolling.
- [ ] An expiring credential with dependent PRs appears as a system item linking to Settings → Credentials for that scope.

## Out of scope

Notifications and digest are [F15](F15-notifications.md).

## Open questions

- ~~Should "requested by name" count as a Focus reason?~~ Decided: yes, "Review requested of you" is the first reason (persona review, December 2026).
