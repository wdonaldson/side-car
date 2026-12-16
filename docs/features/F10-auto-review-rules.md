# F10 Auto-detect and auto-review rules

**Epic:** [#11](https://github.com/wdonaldson/pr-review-dash/issues/11)

- Milestone: M3
- Status: Specified
- Prototype: Settings → Auto-review; Focus → Raised by auto-review

## Problem

Bulk review only works if PRs are already reviewed when someone looks. Reviewing everything wastes money; reviewing nothing wastes reviewer time.

## User stories

- As a reviewer, new PRs and new pushes that match my rules are reviewed automatically, and only the ones that need me are raised.
- As a reviewer, I tune what counts as "raised" per project or repo.

## Behaviour

- Triggers come from sync change events ([F01](F01-sources-and-sync.md)): a new PR, a new push, or a review requested.
- **Rules** are defined at Global. Each has a name, a trigger condition, a scope (all repos, or a list of scopes), a model choice and a "then". Seeded rules:
  1. Review requests to me.
  2. Agent PRs in my teams.
  3. Low-risk fast path.
  4. Re-review on push (changes since the last reviewed commit only).
  5. Everything in a chosen project (off by default).
- Per scope: Auto-review (use my rules / low-risk fast path only / off), and **raise to me when**:
  - high findings, or medium on high-risk PRs (the default);
  - any finding;
  - high findings only.
- A run that crosses the threshold marks the PR *raised*, which puts it in Focus ([F03](F03-focus.md)) and, if enabled, sends a desktop notification ([F15](F15-notifications.md)).
- Never posts ([ADR-0004](../adr/0004-never-auto-post.md)). "Never post automatically" is shown as a fixed setting.
- In a non-Global scope, the rules table shows whether each rule applies there: yes, some repos, or no.

## Acceptance criteria

- [ ] Each seeded rule fires on its fixture event and on nothing else.
- [ ] Re-review on push reviews only changed files, and survives a force-push fixture.
- [ ] The raise threshold resolves per scope.
- [ ] Turning auto-review off for a scope stops runs there.
- [ ] No rule configuration can lead to a post.
