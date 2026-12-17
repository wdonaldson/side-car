**Feature F03** · Focus · **Milestones:** M1 (owner, mention, your PRs), M3 (raised by auto-review) · **Priority:** P0

> **This epic is the source of truth for the feature's scope.** Its sub-issues are the outstanding work. Build it with spec-kit: `/speckit-github-pull 4` ([how](https://github.com/wdonaldson/side-car/blob/main/docs/development-model.md#from-epic-to-code-spec-kit)). Change scope here first; acceptance-criterion IDs never change meaning.

## Problem

Most reviewers don't need a full triage queue. They need to know the few things that are theirs right now, and to finish each one in one or two clicks.

## User stories

- **US1 (P1)** As a reviewer, I open the app and see only the PRs that need me, with the reason for each, critical ones first.
- **US2 (P1)** As a code owner, I see every PR that touches paths I own, even when nobody requested me directly.
- **US3 (P1)** As anyone, I see where someone @mentioned me and can reply without opening the PR.
- **US4 (P1)** As an author, I see what my own PRs need from me.
- **US5 (P1)** As a reviewer, I see PRs my auto-review raised, with the top finding labelled as a suggestion.
- **US6 (P2)** As a busy reviewer, I snooze until something happens, hand off what isn't mine, keep my review load under a cap, and go away without losing track, handing requests to a backup with one click each.

## Visuals

From the [walkthrough](https://github.com/wdonaldson/side-car/blob/main/docs/learn/README.md) (sample data). Each caption ends with the deep link to open in `docs/learn/review-queue.html`. Re-take with `scripts/shoot-visuals.sh docs/visuals/F03-focus`. The acceptance criteria win where a picture differs.

<table>
<tr><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F03-focus/focus-overview.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F03-focus/focus-overview.png" width="420"></a><br><sub>Focus: Critical first, then "Other items that need you" with the five reason blocks<br><code>#tab=focus</code></sub></td><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F03-focus/focus-filter-owner.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F03-focus/focus-filter-owner.png" width="420"></a><br><sub>A reason block selected (You own these paths): the list shows only that reason<br><code>#tab=focus&ff=owner&at=.fsum</code></sub></td></tr>
<tr><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F03-focus/focus-why-here.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F03-focus/focus-why-here.png" width="420"></a><br><sub>"Why is this here?" opened on a card<br><code>#tab=focus&why=1&at=details.whyhere</code></sub></td><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F03-focus/focus-snooze-menu.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F03-focus/focus-snooze-menu.png" width="420"></a><br><sub>Snooze until an event<br><code>#tab=focus&menu=s2&at=.fsel</code></sub></td></tr>
<tr><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F03-focus/focus-not-me-menu.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F03-focus/focus-not-me-menu.png" width="420"></a><br><sub>Not me: hand off, decline, ask for help, remind me<br><code>#tab=focus&menu=n2&at=.fsel</code></sub></td><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F03-focus/focus-your-prs.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F03-focus/focus-your-prs.png" width="420"></a><br><sub>Your PRs: each need as a pill, with Merge only when the platform allows it<br><code>#tab=focus&at=.fsec</code></sub></td></tr>
<tr><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F03-focus/focus-away.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F03-focus/focus-away.png" width="420"></a><br><sub>Away mode banner<br><code>#tab=focus&away=1</code></sub></td><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F03-focus/settings-urgency.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F03-focus/settings-urgency.png" width="420"></a><br><sub>Settings → Focus and urgency: the Critical criteria, thresholds and urgency<br><code>#tab=settings&scope=global&stab=focus</code></sub></td></tr>
</table>

## Behaviour

> **Foundations** ([README](https://github.com/wdonaldson/side-car/blob/main/README.md#foundations)): an approval means a person read the change, and AI is advisory. Every rule below follows from them.

### Layout

Focus has two sections, in this order:
1. **Critical: immediate action required.** Every PR (and system problem) that meets an urgency criterion, as compact rows. See below.
2. **Other items that need you.** Everything else in Focus. Five large **reason blocks** sit above the list, one per reason, each with its count. Clicking a block (or pressing `1`–`5`) filters the list to that reason; clicking it again shows all. The blocks stay pinned at the top while the list scrolls. A PR shown under Critical is not repeated under Other, and the block counts cover Other only.

### Reasons

A PR is in Focus if any of these is true. A card shows every reason that applies.

| Reason | Rule | Card shows | Actions |
|---|---|---|---|
| **Review requested of you** | The platform lists the user (by name, or through a team or group) as a requested reviewer, and it is their turn | Who requested it and when | Review, Snooze, Not me, Open in source |
| **Raised by auto-review** | The latest agent run for the PR is marked raised under the scope's raise threshold ([F10](https://github.com/wdonaldson/side-car/issues/11)) | The top finding by severity, labelled "AI suggestion, may be wrong", with file:line, model and age; "+N more" | Review with findings, Snooze, Not me, Open in source |
| **You own these paths** | GitHub: the user, or a team they belong to, matches a CODEOWNERS rule for a changed file. ADO: a required-reviewer branch policy for a changed path includes the user or their group. | The rule, the path pattern, "via" (team or group) and the number of owned files | Review, Snooze, Not me, Open in source |
| **You were mentioned** | `@user` (or a team the user is in) appears in the description or a comment the user hasn't replied to since | The comment, its author, age and location | Reply inline, Review, Snooze, Open in source |
| **Your PR needs you** | The user is the author and at least one of these holds: replies are waiting on them; checks are failing; there's a merge conflict; changes were requested; it's ready to merge; or it has waited past the SLA with no review | Each need as a pill, and up to two waiting comments | Reply to threads, Merge / Complete (when ready) or Auto-merge / Auto-complete, Re-run failed checks, Nudge reviewers, Open in source |

- PRs by others come first, sorted by score; then a **Your PRs** section.

### Immediate action required

The Critical section lists what is on fire right now. A PR (or a system problem) is in the bar while it meets any criterion that is switched on, and leaves as soon as it doesn't, so the list changes through the day. Criteria, thresholds and urgency are set in **Settings → Focus and urgency**, globally or per scope ([F11](https://github.com/wdonaldson/side-car/issues/12)).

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
- A desktop notification for new Now-level items is available but **off by default** ([F15](https://github.com/wdonaldson/side-car/issues/16)).
- If more than about 5 items meet the criteria most of the time, the criteria are too loose. Settings shows the current count to help tune them.
- **Keyboard**: `j`/`k` move between cards, `enter` opens the selected one, `s` snoozes, `d` opens Not me, `esc` closes a menu. Same model as Full queue.
- **No Approve on cards.** Approving needs every file viewed ([F06](https://github.com/wdonaldson/side-car/issues/7)), so a card offers Review instead.
- **Reasons are icons and tags, not sentences** (constitution VIII, dense not wordy): requested, raised by auto-review, `codeowner`, mention, team, stale and agent owner each have an icon or short tag. The tooltip (a tap popover on touch) gives the detail: who requested it, which rule raised it and at what threshold, which ownership rule and team matched and how many files. A reason the active filter already implies is not repeated on the card. Hovering or focusing the score opens a popover with every reason, any urgency criteria met, the top ranking signals and the scope its settings come from. No standing explanatory text in section headers: a title and a count.
- **Snooze until an event**: until the author pushes, until checks pass, until someone replies to me, for 4 hours, or until tomorrow 9:00. Bot and pipeline comments never wake a snoozed PR. Undo appears in the confirmation toast; there is no "handled" list.
- **Not me**: hand the review to the lowest-load teammate on the owning team, decline it ("not my area"), ask someone to pair, or remind me to follow up. Each of these that changes the PR confirms what is posted and who sees it.
- **Review slots**: the header shows reviews in progress (a file viewed or a draft comment) against a personal cap (default 5). At the cap, new requests suggest a teammate.
- **Follow-ups you promised**: replies like "I'll look tomorrow", and anything added with "Remind me", listed with Open and Done.
- **Away mode**: from the Focus header, with a duration. While away, nothing changes on the platform: new requests are held in an Away list and nothing new counts against you. Each held request offers a one-click "Route to <backup>?" (a reviewer change posted only on that click, constitution IV). A banner shows it with "I'm back".
- A PR leaves Focus as soon as no reason applies (for example, the mention was answered).

## Acceptance criteria

### US1 Layout, Critical and filters
- [ ] **AC-F03-1.1** **Given** fixture data, **when** the user opens Focus, **then** the page shows Critical first, then "Other items that need you" with the five reason blocks, then the cards, and no PR appears without a reason.
- [ ] **AC-F03-1.2** **Given** PRs that meet urgency criteria, **when** Focus renders, **then** every one is listed under Critical (no fold, no rotation, no animation), sorted Now, Today, Soon, then score.
- [ ] **AC-F03-1.3** **Given** more than 5 items meet the criteria, **when** Critical renders, **then** it warns that the criteria are too loose and links to Settings → Focus and urgency.
- [ ] **AC-F03-1.4** **Given** a PR is in Critical, **when** Other renders, **then** that PR is not repeated, and the reason block counts cover Other only.
- [ ] **AC-F03-1.5** **Given** the user clicks a reason block or presses `1`–`5`, **when** the list updates, **then** only PRs with that reason are shown; clicking it again (or "Show all") shows all; the blocks stay pinned while the list scrolls.
- [ ] **AC-F03-1.6** **Given** an item's "1h", **when** clicked, **then** the item hides for an hour and returns if it still meets a criterion.
- [ ] **AC-F03-1.7** **Given** each urgency criterion switched on, **when** a fixture PR starts or stops meeting it, **then** the PR enters or leaves Critical on the next evaluation.
- [ ] **AC-F03-1.8** **Given** a credential expiring within the threshold for a source with PRs that need the user, **when** Focus renders, **then** a system item links to Settings → Credentials for that scope.
- [ ] **AC-F03-1.9** **Given** the Focus count in the top nav, **when** compared with the page, **then** it equals Critical plus Other.

### US2 Code owners
- [ ] **AC-F03-2.1** **Given** a GitHub CODEOWNERS file with overlapping rules, **when** a PR changes a file, **then** the last matching rule decides ownership and team membership is resolved.
- [ ] **AC-F03-2.2** **Given** an ADO required-reviewer branch policy with a path filter, **when** a PR changes a matching path, **then** the user (directly or through a group) is an owner.
- [ ] **AC-F03-2.3** **Given** an owned PR, **when** its card renders, **then** it shows the rule, path pattern, "via" team or group, and the number of owned files.

### US3 Mentions
- [ ] **AC-F03-3.1** **Given** an unanswered @mention of the user or their team, **when** Focus renders, **then** the card shows the comment, author, age and location.
- [ ] **AC-F03-3.2** **Given** the user replies from the card, **when** they send, **then** the reply posts to the right thread on that platform and the mention reason disappears.

### US4 Your PRs
- [ ] **AC-F03-4.1** **Given** the user's own PRs, **when** each has replies waiting, failing checks, a conflict, changes requested, is ready to merge, or waited past the SLA with no review, **then** "Your PRs" shows each need as a pill.
- [ ] **AC-F03-4.2** **Given** the platform says a PR can merge, **when** its card renders, **then** Merge / Complete is offered; otherwise Auto-merge / Auto-complete is offered; both confirm before acting.

### US5 Raised by auto-review
- [ ] **AC-F03-5.1** **Given** a run marked raised under its scope's threshold, **when** the card renders, **then** it shows the top finding by severity labelled "AI suggestion, may be wrong", with file:line, model, age and "+N more".

### US6 Workload controls
- [ ] **AC-F03-6.1** **Given** any Focus card, **when** it renders, **then** it has no Approve action; it offers Review.
- [ ] **AC-F03-6.2** **Given** any fixture card, **when** the user hovers, focuses or taps its reason icons or score, **then** a popover lists every reason, every urgency criterion met, the top ranking signals and the scope its settings come from.
- [ ] **AC-F03-6.3** **Given** the user snoozes until the author pushes, checks pass or someone replies, **when** exactly that event happens, **then** the PR returns; bot and pipeline comments never wake it; Undo appears in the toast.
- [ ] **AC-F03-6.4** **Given** Not me → hand off, decline or ask for help, **when** chosen, **then** a confirmation says what is posted and who sees it, and on confirm the platform's reviewers update correctly on both platforms.
- [ ] **AC-F03-6.5** **Given** the review-slot cap (default 5) is reached, **when** a new request arrives, **then** the header shows the cap and the request suggests the lowest-load teammate.
- [ ] **AC-F03-6.6** **Given** away mode with a named backup, **when** a new request arrives, **then** nothing is changed on the platform: the request is held in an Away list, nothing counts against the user's SLA or load, and each held request offers a one-click "Route to <backup>?" that posts the reviewer change only when clicked (constitution IV). "I'm back" ends away mode and shows what arrived.
- [ ] **AC-F03-6.7** **Given** Focus, **when** `j`/`k`/`enter`/`s`/`d`/`esc`/`1`–`5` are pressed, **then** each does what the footer says, and Critical rows are part of the `j`/`k` ring.
- [ ] **AC-F03-6.8** **Given** thresholds or criteria overridden for one project, **when** Focus evaluates its PRs, **then** the overrides apply there only.
- [ ] **AC-F03-6.9** **Given** a Focus filter or queue view, **when** cards render, **then** reasons are icons or tags with tooltips and accessible labels, a reason implied by the active filter is not repeated, and no section shows explanatory sentences (title and count only).

## Edge cases

- A PR with every reason shows them all on one card, filed under each matching block.
- A PR leaves Focus as soon as no reason applies (the mention answered, the review submitted).
- Snooze "until checks pass" on a PR whose checks never run: it returns at the next business day 9:00 and says why.

## Success measures

- **SC-F03-1** Critical holds 5 or fewer items on at least 90% of pilot days with default criteria.
- **SC-F03-2** Median time from opening the app to opening the first PR that needs you is under 15 seconds in the lab.

## Out of scope

Notifications and digest are [F15](https://github.com/wdonaldson/side-car/issues/16).

## Open questions

- ~~Should "requested by name" count as a Focus reason?~~ Decided: yes, "Review requested of you" is the first reason (persona review, December 2026).

## Slices

The sub-issues of this epic deliver it; each names the acceptance criteria it covers. The owner closes the epic when every sub-issue is closed and converge reports Converged.

## Execution (spec-kit)

<!-- speckit:execution:start -->
Not pulled yet.
<!-- speckit:execution:end -->


