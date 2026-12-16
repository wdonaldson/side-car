# F02 Full queue and ranking

**Epic:** [#3](https://github.com/wdonaldson/pr-review-dash/issues/3)

- Milestone: M1
- Status: Specified
- Prototype: Full queue tab

## Problem

Waiting time, not reading time, drives review latency. The tail matters most. Reviewers need one ranked list and a single "next PR" action.

## User stories

- As a reviewer, I see every PR waiting on me across both platforms, best first, and press `n` for the next one.
- As a reviewer, I understand why a PR is ranked where it is.
- As a lead, I switch between views (my team, past p75 wait, unowned agent PRs, over size budget, ready to merge) without building queries.

## Behaviour

- **Score** = the sum of weighted signals, each shown in "Why it's ranked here" with its points:
  - age relative to the team's p75 pickup time;
  - blocking other PRs (stack, or a PR that names it as a dependency);
  - you are a required reviewer or code owner;
  - replies waiting on you;
  - checks state;
  - size (a penalty above the size budget);
  - agent-authored with no owner;
  - AI risk or raised;
  - new commits since your review.

  Weights are Global settings with defaults; the formula is a pure function in `server/ranking`.
- **Views**:
  - My queue: waiting on me, raised by auto-review, replies waiting on me, my teams, my PRs needing action, low-risk fast path.
  - Attention: past p75 wait, unowned agent PRs, over size budget, ready to merge.
  - Sources: GitHub, Azure DevOps, agent-authored, all open.
- **Columns**: score, PR (title, platform, repo, number, ↗ open in source, badges), author (agent and directing human), risk tier, size, merge readiness, AI, waiting time with a bar against the SLA.
- **Keyboard**: `j`/`k` move, `enter` review, `n` next PR, `a` approve (when allowed), `r` request changes, `s` snooze, `x` select, `g` group by, `/` search, `f` Focus, `h` Team health.
- **Search** covers title, repo, number, author, work item and comment text in the cache.
- Selecting a PR fills the action column ([F05](F05-merge-readiness-and-actions.md)).

## Acceptance criteria

- [ ] On fixture data with 50 PRs across 3 GitHub orgs and 2 ADO projects, the default view lists the PRs waiting on the user, sorted by score.
- [ ] Every PR shows its score breakdown, and the breakdown sums to the score.
- [ ] Each view's count in the sidebar matches the rows it shows.
- [ ] `n` selects the top PR of "Waiting on me" from any view.
- [ ] All listed shortcuts work and are shown in the footer.
- [ ] Rendering 500 PRs stays under 100 ms per re-render on a 2020-era laptop.

## Out of scope

Grouping and bulk actions are [F08](F08-bulk-actions.md). The review screen is [F06](F06-in-app-review.md).

## Open questions

- Default weights: start from the prototype's, then tune from pilot data.
