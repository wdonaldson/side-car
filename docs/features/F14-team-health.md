# F14 Team health and the pilot

**Epic:** [#15](https://github.com/wdonaldson/pr-review-dash/issues/15)

- Milestone: M5
- Status: Specified
- Prototype: Team health tab

## Problem

Managers need to see whether reviews are flowing, and the project needs to prove it is faster than the native UIs, without creating individual leaderboards.

## Behaviour

- **Tiles**:
  - p75 pickup time;
  - p75 time in review;
  - open PRs;
  - agent-authored share;
  - unowned agent PRs;
  - merged without human review (outside fast-path policy).
- **Charts**:
  - review load by team (human versus agent, past p75);
  - p75 time in review over 12 weeks;
  - AI reviewer signal (acted on, dismissed, never looked at);
  - oldest waiting PRs.
- **AI reviewer signal is a measurement, not a target.** There is no goal for the acted-on rate; pushing it up would pressure people to accept findings.
- **Team-level only.** Every speed metric is paired with a review-depth guardrail (time spent per 100 changed lines) so speed can't come from skimming.
- **Pilot kit**:
  - capture a baseline from the platform APIs;
  - a seeded lab protocol with timed tasks: find the top-priority PR, post a first comment, re-review after a force-push, read and approve two small PRs (approval needs every file viewed, so the timing includes reading);
  - an export for comparison.

## Acceptance criteria

- [ ] Metrics computed from fixture event streams match hand-calculated values.
- [ ] No view shows per-person rankings.
- [ ] The lab protocol runs end to end on fixture data and exports timings.

## Open questions

- Team-wide view: each user sees only what their credentials can see. A shared view needs export and merge, or a small shared service. Owner decision before M5.
