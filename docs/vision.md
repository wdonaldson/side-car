# Vision

## The problem

Engineering teams that use GitHub and Azure DevOps together are getting more pull requests than they can review, and a growing share are written by coding agents. Research for this project ([evaluation](research/pr-review-tooling-evaluation.md)) found:

- **Time goes to waiting, not reading.** The tail of the queue (p75 time to first review) drives both delay and developer frustration. Meta raised review actions by 17% just by putting the next PR in front of reviewers. Microsoft's Nudge cut the time overdue PRs spent waiting by 60%.
- **Agent PRs are larger, and often have no owner.** They wait longest when no person is accountable for them.
- **AI review output adds reading load** unless it is ranked and filtered.
- **No open-source tool covers both platforms well.** The best existing stack scored 50 of 100 against criteria taken from the research; the native UIs scored 33.

## The goal

Make it significantly faster for each team member to **see** what needs them, **decide** whether to engage, **review** and **respond**, across every GitHub org and Azure DevOps project they work in.

## Who it is for

- **Reviewers** get one place for everything waiting on them, ranked, and can review and reply without opening five tabs.
- **Authors** see what their own PRs need: replies, failing checks, conflicts, and whether they are ready to merge.
- **Engineering managers** see queue health per team, unowned agent PRs and reviewer load, without individual leaderboards.

## Two ways to work

- **Focus** (the default) is a short list of only what needs you. Something lands there for one of five reasons:
  1. your review was requested;
  2. your auto-review raised it;
  3. you own the paths it changes;
  4. someone mentioned you;
  5. it's your own PR and it needs you.

  Each card has the one or two actions that usually finish it.
- **Full queue** is every PR, ranked, with views, grouping and bulk actions, for people who triage a lot or manage a team.

## Principles

1. **An approval means a person read the change**, and **AI is advisory**. These two come before everything below; see the README's Foundations.
2. **Queue first.** Speed comes from what you see next, not from a faster diff.
3. **Local first.** The app, its data and its AI reviews run on your machine. The only servers it talks to are GitHub, Azure DevOps and the AI engine you choose.
4. **You post, the agent suggests.** Nothing is posted on your behalf without a click.
5. **Your checkout is yours.** Agent reviews use a separate worktree per PR.
6. **Both platforms, one model.** GitHub and Azure DevOps are equal citizens.
7. **Explainable ranking.** Every PR says why it is where it is.
8. **Team-level metrics only.** No individual leaderboards, and every speed metric is paired with a check that review depth hasn't dropped, so speed can't come from skimming.

## Non-goals

- Replacing GitHub or Azure DevOps as the system of record. State lives there; the app caches it.
- A hosted service in phase 1. Each developer runs a standalone copy on their own machine; a hosted mode may come later, and the architecture names where it would attach.
- Writing code or auto-fixing PRs. Agents review; people decide.
- Ranking or scoring individual people.

## How we will know it works

The pilot runs a measured comparison against the native UIs ([F14](https://github.com/wdonaldson/pr-review-dash/issues/15)). The targets below are proposals for the owner to confirm:

- Seeded lab tasks are at least twice as fast. The tasks are: find the top-priority PR, post a first comment, re-review after a force-push, and read and approve two small PRs.
- p75 time in review falls by at least 30% over six weeks for the pilot group.
- AI findings: we measure how many are acted on, dismissed or ignored, per model, and set no target for it. A rising noise rate means the prompt or model needs changing.
- No rise in merges without human review outside the agreed fast-path policy.

If the app misses these, keep the cheaper parts (AI pre-review in CI, a diff tool) and stop building.
