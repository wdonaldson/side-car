**Feature F04** · Provenance and ownership · **Milestones:** M1 · **Priority:** P0

> **This epic is the source of truth for the feature's scope.** Its sub-issues are the outstanding work. Build it with spec-kit: `/speckit-github-pull 5` ([how](https://github.com/wdonaldson/side-car/blob/main/docs/development-model.md#from-epic-to-code-spec-kit)). Change scope here first; acceptance-criterion IDs never change meaning.

## Problem

Agent-authored PRs stall when no person is accountable for them, and reviewers judge them differently from PRs written by a person.

## User stories

- **US1 (P1)** As a reviewer, I see whether a PR was written by an agent, which one, and who directed it.
- **US2 (P1)** As a lead, I see agent PRs with no accountable human and can assign one or close them.
- **US3 (P2)** As a reviewer, I see the risk tier and the path rule that set it, and the linked work item.

## Visuals

From the [walkthrough](https://github.com/wdonaldson/side-car/blob/main/docs/learn/README.md) (sample data). Each caption ends with the deep link to open in `docs/learn/review-queue.html`. Re-take with `scripts/shoot-visuals.sh docs/visuals/F04-provenance-and-ownership`. The acceptance criteria win where a picture differs.

<table>
<tr><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F04-provenance-and-ownership/queue-agent-authored.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F04-provenance-and-ownership/queue-agent-authored.png" width="420"></a><br><sub>Agent-authored PRs: the agent and the directing human ("for <name>") in the Author column<br><code>#view=agent</code></sub></td><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F04-provenance-and-ownership/queue-unowned.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F04-provenance-and-ownership/queue-unowned.png" width="420"></a><br><sub>Unowned agent PRs, with Assign owner<br><code>#view=unowned</code></sub></td></tr>
<tr><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F04-provenance-and-ownership/provenance-panel.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F04-provenance-and-ownership/provenance-panel.png" width="420"></a><br><sub>The action column's ranking and provenance section for an agent PR<br><code>#view=agent&sel=11&at=text:Ranking and provenance</code></sub></td></tr>
</table>

## Behaviour

- **Agent detection**, in order of confidence:
  1. a bot or app author (Dependabot, Renovate, Copilot agent, Codex, a Claude GitHub App);
  2. `Co-Authored-By` trailers or agent signatures in commits;
  3. a configured branch prefix (for example `claude/`, `codex/`);
  4. labels.

  Each rule is a setting.
- **Accountable human**: the person who opened the PR on the agent's behalf, the assignee, or the user set with "Assign owner". It is stored as a PR assignee on GitHub, and as an assigned reviewer marked required on ADO, or as a tag. Shown as "for <name>".
- **Unowned**: an agent PR with no accountable human. It gets an "unowned agent PR" badge and appears in the "Unowned agent PRs" view. An optional Global policy can auto-close it after N days, but only with a comment and only through a bulk action the user confirms ([ADR-0004](https://github.com/wdonaldson/side-car/blob/main/docs/adr/0004-never-auto-post.md)).
- **Work item**: the linked GitHub issue or ADO work item (`AB#`), shown in the PR row and provenance.
- **Risk tier**: high, medium or low, from path rules (Global, overridable per scope), with the matching path shown.

## Acceptance criteria

### US1 Detection
- [ ] **AC-F04-1.1** **Given** fixture agent PRs for each detection rule (bot author, Co-Authored-By trailer, branch prefix, label), **when** synced, **then** each is flagged with the right agent name and the rule that matched.
- [ ] **AC-F04-1.2** **Given** an agent PR with an accountable human, **when** it renders, **then** the Author column shows the agent and "for <name>".

### US2 Ownership
- [ ] **AC-F04-2.1** **Given** an agent PR with no accountable human, **when** it renders, **then** it has the "no owner" badge and appears in "Unowned agent PRs".
- [ ] **AC-F04-2.2** **Given** the user chooses Assign owner and picks a person, **when** confirmed, **then** the platform is updated (GitHub assignee; ADO required reviewer or tag) and the badge clears.
- [ ] **AC-F04-2.3** **Given** the user is the accountable owner of an agent PR, **when** they review it, **then** Approve is blocked ("another reviewer approves") (principle I).
- [ ] **AC-F04-2.4** **Given** the optional auto-close policy, **when** an unowned agent PR passes N days, **then** it is proposed for closing in a bulk action with a comment, and nothing closes without the user's confirm.

### US3 Risk and work items
- [ ] **AC-F04-3.1** **Given** overlapping path rules, **when** risk is computed, **then** the first matching rule sets the tier and is shown with its path.
- [ ] **AC-F04-3.2** **Given** a linked GitHub issue or ADO work item (`AB#`), **when** the PR renders, **then** the link shows in the row and in provenance.

## Edge cases

- A human pushes commits onto an agent's branch: the PR stays agent-authored and lists both.
- An agent PR opened by a person through a bot account: the person is the accountable human.

## Success measures

- **SC-F04-1** Unowned agent PRs older than 2 days fall to zero within four pilot weeks.

## Out of scope

Agent-specific review prompts belong to [F09](https://github.com/wdonaldson/side-car/issues/10).

## Slices

The sub-issues of this epic deliver it; each names the acceptance criteria it covers. The owner closes the epic when every sub-issue is closed and converge reports Converged.

## Execution (spec-kit)

<!-- speckit:execution:start -->
Not pulled yet.
<!-- speckit:execution:end -->

