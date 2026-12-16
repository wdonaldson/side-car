# 0004: Nothing is posted without an explicit user action

- Status: Accepted
- Date: 2026-12-16
- Deciders: owner

## Context

AI review produces noise and can be steered by text in the PR it reads. Comments, votes and merges posted under a person's identity are hard to take back and affect teammates.

## Decision

The app never posts a comment, reply, vote, approval, merge, label or nudge to GitHub or Azure DevOps unless the user clicked or pressed a key for that specific action, or confirmed a bulk action whose exact list of PRs it showed. AI findings stay in the app until the user chooses "Post to PR". No setting can turn automatic posting on.

## Consequences

- Auto-review can run freely, because its output is private until promoted.
- The dismiss rate of findings becomes a measurable noise signal ([F14](https://github.com/wdonaldson/side-car/issues/15)).

## Alternatives considered

| Option | Why it lost |
|---|---|
| Auto-post findings above a confidence threshold | AI review produces noise and can be steered by the PR it reads; posts under a person's identity are hard to take back (Context) |
| A setting that turns automatic posting on | A setting can be changed by mistake or by a hostile PR's instructions; the rule has no switch |
| One approval for a whole bulk action without showing the list | The user must see the exact PRs before confirming (Decision) |
