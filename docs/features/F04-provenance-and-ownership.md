# F04 Provenance and ownership

**Epic:** [#5](https://github.com/wdonaldson/pr-review-dash/issues/5)

- Milestone: M1
- Status: Specified
- Prototype: Author column, action column → Ranking and provenance

## Problem

Agent-authored PRs stall when no person is accountable for them, and reviewers judge them differently from PRs written by a person.

## User stories

- As a reviewer, I see whether a PR was written by an agent, which one, and who directed it.
- As a lead, I see agent PRs with no accountable human and can assign one or close them.

## Behaviour

- **Agent detection**, in order of confidence:
  1. a bot or app author (Dependabot, Renovate, Copilot agent, Codex, a Claude GitHub App);
  2. `Co-Authored-By` trailers or agent signatures in commits;
  3. a configured branch prefix (for example `claude/`, `codex/`);
  4. labels.

  Each rule is a setting.
- **Accountable human**: the person who opened the PR on the agent's behalf, the assignee, or the user set with "Assign owner". It is stored as a PR assignee on GitHub, and as an assigned reviewer marked required on ADO, or as a tag. Shown as "for <name>".
- **Unowned**: an agent PR with no accountable human. It gets an "unowned agent PR" badge and appears in the "Unowned agent PRs" view. An optional Global policy can auto-close it after N days, but only with a comment and only through a bulk action the user confirms ([ADR-0004](../adr/0004-never-auto-post.md)).
- **Work item**: the linked GitHub issue or ADO work item (`AB#`), shown in the PR row and provenance.
- **Risk tier**: high, medium or low, from path rules (Global, overridable per scope), with the matching path shown.

## Acceptance criteria

- [ ] Fixture agent PRs from each detection rule are flagged, with the right agent name.
- [ ] "Assign owner" sets the accountable human on both platforms, and the badge clears.
- [ ] Risk tier comes from the first matching path rule, and the rule is shown.
- [ ] Linked work items show for GitHub issues and ADO work items.

## Out of scope

Agent-specific review prompts belong to [F09](F09-agentic-review.md).
