# F08 Grouping and bulk actions

**Epic:** [#9](https://github.com/wdonaldson/pr-review-dash/issues/9)

- Milestone: M4
- Status: Specified
- Prototype: Full queue → select two or more PRs

## Problem

Leads and heavy reviewers handle many similar PRs, such as dependency bumps, docs and trivial agent PRs. Doing them one at a time is slow.

## User stories

- As a lead, I group the queue by repo, risk, author type, team, work item, stack or platform, and select a whole group.
- As a reviewer, I quick-select approvable, unowned agent, over budget, failing checks, or past p75 PRs.
- As anyone, I apply one action to many PRs, see which ones it applies to and why the others are skipped, and confirm.

## Behaviour

- Checkboxes per row and per group, and select all. `x` toggles the current row; `esc` clears.
- With two or more PRs selected, the action column becomes the **bulk panel**:
  - the selection mix (platform, risk);
  - each action with the number of PRs it applies to;
  - a confirm card listing the PRs it applies to and the skipped ones with reasons.
- Bulk actions:
  - Run AI review;
  - Approve, **deliberately narrow**: only PRs that are human-authored, low risk, with every changed file viewed, green checks, no open AI findings, and that pass the content check (no new install or postinstall scripts, no new dependencies, no CI or pipeline config changes). At most 5 per batch; the rest are listed as left out. The confirm card shows each PR's size and head commit. Agent-authored PRs are always approved one at a time;
  - Merge when ready;
  - Assign reviewer (lowest load on the owning team);
  - Assign owner;
  - Re-run checks;
  - Request split;
  - Add label or tag;
  - Snooze;
  - Close (unowned agent PRs only, with a comment).
- Actions run on both platforms in one go and report "N done (x GitHub, y ADO), z skipped".
- Every bulk post is confirmed with the exact list ([ADR-0004](../adr/0004-never-auto-post.md)).

## Acceptance criteria

- [ ] Grouping by each key gives correct groups, sorted by their best score.
- [ ] Eligibility and skip reasons are correct for every action on mixed fixture selections.
- [ ] Bulk approve never includes an agent-authored PR, a PR with an unviewed file, or a PR failing the content check, and never more than 5.
- [ ] Nothing posts before the confirm click.
- [ ] Partial failures are reported per PR and leave the rest done.
