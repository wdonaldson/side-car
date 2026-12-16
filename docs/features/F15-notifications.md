# F15 Notifications, nudges and digest

**Epic:** [#16](https://github.com/wdonaldson/pr-review-dash/issues/16)

- Milestone: M5
- Status: Specified

## Problem

Notifications from the platforms are noisy. Targeted nudges on stale PRs cut waiting time sharply, but only if they are rare and relevant.

## Behaviour

- **Morning digest is the default**: one summary of Focus a day at a chosen time (default 9:00).
- **Desktop notifications are opt-in**, each kind separately: raised to you, mentioned, your PR ready to merge, new Now-level Immediate action item. Each one costs attention, so all start off.
- **Nudge reviewers** on your own PR: posts one comment or re-requests review. At most one a day per reviewer, only after the SLA, only on a click ([ADR-0004](../adr/0004-never-auto-post.md)).
- **Quiet hours**, and an "activity-aware" rule: no nudge while the reviewer has an open review in progress.
- Later: Teams or Slack digests.

## Acceptance criteria

- [ ] A fresh install sends only the digest; every real-time kind is off until turned on.
- [ ] Each notification fires once per event and respects quiet hours.
- [ ] Nudge is rate-limited per reviewer and never fires without a click.
