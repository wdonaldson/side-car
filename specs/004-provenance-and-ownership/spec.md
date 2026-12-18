# Feature Specification: F04 Provenance and ownership

**Feature Branch**: `f04-provenance-and-ownership` (the planning PR is `f04-spec`)

**Created**: 2026-12-17

**Status**: Specified, clarified and planned for the **v0.1 slices only** (#49 and #50). Nothing is built. Waiting for the PO's approval of the plan; the epic's Execution block and the board status are not written until then.

**Input**: Epic #5, pulled with `/speckit-github-pull 5`

## Source *(mandatory)*

- **Epic**: [#5](https://github.com/wdonaldson/side-car/issues/5), pulled 2026-12-17 (snapshot in `github/`)
- **Milestone(s)**: M1 (detection, the accountable human, the unowned badge and view, risk tiers and the rule shown); M2 (Assign owner and the Approve block, #51); not in any milestone yet (the work item link, the auto-close policy: question 3)
- **Walkthrough**: [`#view=agent`](../../docs/learn/review-queue.html#view=agent), [`#view=unowned`](../../docs/learn/review-queue.html#view=unowned), [`#view=agent&sel=11&at=text:Ranking and provenance`](../../docs/learn/review-queue.html#view=agent&sel=11&at=text:Ranking%20and%20provenance)
- **Plan, data model, tasks**: [plan.md](plan.md), [data-model.md](data-model.md), [tasks.md](tasks.md)
- **Scope of this planning pass (the PO's brief)**: the v0.1 issues only, #49 (agent PR detection and the accountable human) and #50 (risk tiers from path rules, showing the matching rule). #51 (Assign owner, M2) is described so the v0.1 shapes do not block it, and is not planned in detail.
- **Built already** (this feature reads them, it does not rebuild them): the criteria engine, catalogue, explainer and floors (F17), including the criterion kinds `agent-detector` and `risk-tier`, the facts `author.type`, `author.agentName`, `author.accountableHuman`, `risk.tier` and `risk.ruleMatched` (defined in the catalogue, **filled by no provider yet**), the built-in criteria `agent.*` and `risk.*` and the views "Unowned agent PRs" and "Agent-authored" in `packs/builtin.json`; the file and content fact providers in `facts`; the ownership matcher `facts/domain/ownership.ts` (F03 T021); the neutral PR model with `author.kind`, `labels`, `headRef` and `workItems` (F01). The Full queue shows every bot or service account as an agent with "owner unknown" today (F02 plan D5a) and the risk tier as "unknown".

## Constitution check *(mandatory)*

- **I. An approval means a person read the change**: this feature makes the author of a PR visible and, in the later slice, blocks the accountable owner of an agent PR from approving it (AC-F04-2.3, #51). In v0.1 it adds no approval path. It also feeds the floors that protect approval: bulk approve and the fast path read `author.type` and `risk.tier`, and both refuse while either is `unknown` (the floors are code, ADR-0014), so a PR whose provenance cannot be told is never offered for a quick approval.
- **II. AI is advisory**: detection and risk are deterministic rules over platform data. The validator already rejects `ai.*` facts in `agent-detector` and `risk-tier` criteria, and the risk-tier floor says the AI never sets or lowers a tier. This feature adds no AI input.
- **III. GitHub holds the scope; the loop closes there**: the ACs below are the epic's, with its IDs and wording. Where the epic's text and a sub-issue's differ (the epic lists Dependabot and Renovate under agent detection; question 1) the epic wins until the owner edits it. Every task is a slice of #49 or #50, or says it is a new slice.
- **IV. Nothing posts without a click**: v0.1 only reads. Assign owner and the auto-close proposal (#51 and later) post through `actions` with a click-minted action id and the confirmation ADR-0004 requires; this feature builds no write port.
- **V. Safe by construction**: commit messages, branch names, labels and PR text are untrusted. They reach a rule only through `containsAny` on literal strings and `glob` on a name; no pattern is compiled from them, they are stored as short extracted lines (never whole messages), never logged, and shown only as plain text.
- **VI. Both platforms or it isn't done**: every detection rule and every risk rule is proven over the mock GitHub and the mock Azure DevOps. Where the platforms differ (assignees, commit trailers) the Platform notes say what each can know, and what a platform cannot say is `unknown`.
- **VII. Built to grow**: detection rules and risk rules are **criteria data** (`agent-detector` and `risk-tier`), edited in Settings, versioned, and resolved through the scope cascade; the defaults are data in the built-in pack, with no client or company name in them. The fact providers are the code extension point (ADR-0013, ADR-0014).
- **VIII. Calm by default**: the agent and the person it is "for" are in the Author column, not in a banner; the unowned badge is one small tag; risk is a tier and its rule's name, with the path on demand. Nothing animates.
- **IX. Evidence over assertion**: every AC and the success measure have a planned proof ([plan.md](plan.md#proof-for-every-ac)); screenshots come from the running app on mock data.
- **X. Proven by section** and **XI. Transparent by default**: the logic lives in `facts` (tier 4) with a test-first unit suite and a proof suite; "Why is this an agent PR?" and "Why this tier?" are the criteria engine's own `explain` output, not text this feature writes.
- **XII. Every screen, every device**: the Author column, the badge, the risk tag and the provenance section are proven at 390, 768 and 1440.

## Visuals *(mandatory for anything a user sees)*

| View | What it shows |
|---|---|
| ![Agent-authored PRs](../../docs/visuals/F04-provenance-and-ownership/queue-agent-authored.png) | Agent-authored PRs: the agent and the directing human ("for <name>") in the Author column. Deep link `#view=agent`. |
| ![Unowned agent PRs](../../docs/visuals/F04-provenance-and-ownership/queue-unowned.png) | Unowned agent PRs, with Assign owner (the button is #51, M2). Deep link `#view=unowned`. |
| ![The provenance section](../../docs/visuals/F04-provenance-and-ownership/provenance-panel.png) | The action column's ranking and provenance section for an agent PR. Deep link `#view=agent&sel=11&at=text:Ranking and provenance`. |

The acceptance criteria win where a picture differs. Retake with `scripts/shoot-visuals.sh docs/visuals/F04-provenance-and-ownership`.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See that an agent wrote it, which one, and who directed it (Priority: P1)

A reviewer opens the queue. Every PR an agent wrote says so in the Author column: the agent's name and "for <name>", the person accountable for it. A PR written by a person looks as it did. When the app cannot tell (the commit messages could not be read, a rule needs a fact it does not have), the PR is not called human; it says its author type is not known.

**Why this priority**: reviewers judge agent PRs differently, and the Unowned view and the floors (fast path, bulk approve) depend on the same answer.

**Independent Test**: on the mock platforms, sync one PR per detection rule (a bot author, a `Co-Authored-By` trailer, a branch prefix, a label) and one human PR; open the queue; read the Author column and the provenance section.

**Acceptance Scenarios** (IDs from the epic; never renumbered):

- **AC-F04-1.1** **Given** fixture agent PRs for each detection rule (bot author, Co-Authored-By trailer, branch prefix, label), **when** synced, **then** each is flagged with the right agent name and the rule that matched.
- **AC-F04-1.2** **Given** an agent PR with an accountable human, **when** it renders, **then** the Author column shows the agent and "for <name>".

### User Story 2 - See the agent PRs nobody is accountable for (Priority: P1)

A lead opens the Unowned agent PRs view and sees every agent PR with no accountable human, each with a badge. (Assigning an owner, and the Approve block, are the M2 slice #51.)

**Why this priority**: an agent PR nobody owns stalls; the first step is seeing it.

**Independent Test**: sync an agent PR opened by a service account with no assignee, and one with an assignee; open the view.

**Acceptance Scenarios**:

- **AC-F04-2.1** **Given** an agent PR with no accountable human, **when** it renders, **then** it has the "no owner" badge and appears in "Unowned agent PRs".
- **AC-F04-2.2** **Given** the user chooses Assign owner and picks a person, **when** confirmed, **then** the platform is updated (GitHub assignee; ADO required reviewer or tag) and the badge clears. *(M2, #51: not in this plan's build.)*
- **AC-F04-2.3** **Given** the user is the accountable owner of an agent PR, **when** they review it, **then** Approve is blocked ("another reviewer approves") (principle I). *(M2, #51: not in this plan's build.)*
- **AC-F04-2.4** **Given** the optional auto-close policy, **when** an unowned agent PR passes N days, **then** it is proposed for closing in a bulk action with a comment, and nothing closes without the user's confirm. *(No sub-issue yet: question 3.)*

### User Story 3 - See the risk tier and the rule that set it (Priority: P2)

A reviewer sees a high, medium or low risk tag on a PR, and the name of the rule that set it, with the path that matched. The tiers and the rules are settings: the defaults are data, and a repo or a project can override them.

**Why this priority**: it says where to look first, and it is the input to the fast path and bulk approve.

**Independent Test**: sync PRs touching a sensitive path, only source, and only docs; read the tag and open its explanation; override the rule at a repo and see the tier and the rule change.

**Acceptance Scenarios**:

- **AC-F04-3.1** **Given** overlapping path rules, **when** risk is computed, **then** the highest tier any matching rule gives sets the tier, whatever the order of the rules, and the first rule at that tier is shown with its path. *(Decision D1, owner: the epic said "the first matching rule"; a low rule listed first must not lower a tier a later high rule sets.)*
- **AC-F04-3.2** **Given** a linked GitHub issue or ADO work item (`AB#`), **when** the PR renders, **then** the link shows in the row and in provenance. *(No sub-issue yet: question 3.)*

### Edge Cases

From the epic:

- A human pushes commits onto an agent's branch: the PR stays agent-authored and lists both.
- An agent PR opened by a person through a bot account: the person is the accountable human.

Added by this spec (none changes an AC):

- **Nothing can be told**: a PR whose cached detail lacks what a rule reads (a source not yet fully synced, commit messages that could not be read) is `unknown` for that rule. The queue says "author type not known", never "human"; the Unowned view leaves it out and its hint says how many and why (the Full queue's rule for a view that needs an unknown fact).
- **A person's PR that carries an agent trailer** (a developer used an agent): the person is the author and the accountable human, so the PR is an agent PR with an owner, shown "Claude for <person>". It is not unowned.
- **Two rules match** (a trailer says Claude, a branch prefix says Codex): the rule with the higher confidence decides the agent's name; on a tie the earlier criterion in the pack decides; every rule that matched is listed in the explanation.
- **A bot PR with an assignee**: the assignee, when a person, is the accountable human. An assignee that is a team, or a bot, is not.
- **The assignee cannot be linked to a person in the directory**: the accountable human is the platform account, shown by its display name; it is not "unowned".
- **A rule disabled or edited at a scope**: the PR's answer follows the criteria in force at its repo's scope; the explanation names the scope the rule came from.
- **Risk: an earlier rule cannot be evaluated** (the content check could not read a manifest): the tier is `unknown`, and the tag says which fact was missing, unless the highest tier a matching rule gives is already at least the tier of every rule that could not be evaluated (question 2, D1).
- **Risk: no rule matches**: the tier is `unknown` with "no risk rule applies", never "low".
- **A rule that names a path the PR does not touch** is never shown; the path shown is a changed file that matched.
- **A renamed or moved file**: both the old and the new path are considered for a path rule (the neutral model carries `oldPath`).
- **Hostile text** in a branch name, label or commit message is matched literally and shown, if at all, as plain text, truncated; it cannot change a criterion or a setting.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Agent detection and risk tiers MUST be **fact providers** registered with the criteria engine, so that the queue, Focus, the fast path, bulk approve and every view read the same answer for a PR. No section may compute author type or risk tier on its own.
- **FR-002**: Detection MUST evaluate the enabled `agent-detector` criteria at the PR's repo scope, in four kinds of evidence in order of confidence: a bot or app author, `Co-Authored-By` trailers or agent signatures in commits, a configured branch prefix, labels. Each rule is a criterion with its own setting; the defaults are data in the built-in pack.
- **FR-003**: When several detectors match, the facts MUST carry the agent name and the rule of the highest-confidence match (ties to the earlier criterion), and the explanation MUST list every match.
- **FR-004**: `author.type` MUST be exactly one of `human`, `bot`, `agent`, or unknown. It is `human` only when the platform says the account is a person and no enabled detector matched **and every detector could be evaluated**; it is never `human` by default. (A dependency bot's type is question 1.)
- **FR-005**: The accountable human MUST be: for an agent PR the author when the author is a person; otherwise the first assignee that is a person; otherwise none (empty: the PR is unowned). It is `unknown` when the facts it needs are unknown. On a platform with no assignee (Azure DevOps) the rule is question 2.
- **FR-006**: A PR is **unowned** when `author.type` is `agent` and the accountable human is empty. An unknown accountable human is not unowned.
- **FR-007**: The Author column MUST show the agent's name and "for <name>" for an agent PR with an accountable human, and the "no owner" badge for an unowned one; a PR whose author type is unknown MUST say so.
- **FR-008**: The risk tier MUST be the **highest tier of any enabled `risk-tier` criterion that matches** (high over medium over low), whatever the order of the criteria in force (D1), with `risk.ruleMatched` the id of the first matching criterion at that tier and the rule's name and the first matching changed path available to show. The tier is `unknown` when no rule matches, and when a rule that could not be evaluated could have set a higher tier than the matched one (question 2). AI MUST NOT set or lower a tier.
- **FR-009**: Risk rules MUST live in the `criteria` collection setting, Global with an override per scope (project, repo), edited like any criterion; a change takes effect on the next evaluation and is recorded as a criteria version.
- **FR-010**: The neutral PR model MUST carry what the rules need and nothing else: the PR's assignees (accounts) and the **trailer and signature lines** of its commits (bounded lines, never whole messages). A platform that cannot supply either says so, and the dependent facts are `unknown` for it.
- **FR-011**: Nothing in this feature posts, labels, assigns, comments or closes. The only requests are reads, inside the sync budget.
- **FR-012**: Computing author type, accountable human and risk tier for 500 PRs MUST add less than 25 ms to the engine's own evaluation (a benchmark beside F17's `bench:criteria`).
- **FR-013** *(M2, #51)*: Assign owner and the Approve block use the same facts and are not built in this plan.

### Key Entities

- **Agent detection result** (derived, not stored): the agent's name, the matching rule (a criterion id and its label), its confidence, and the other rules that matched.
- **Accountable human** (derived): a person reference (a directory person when the account is linked to one, otherwise the platform account) with its display name, and how it was decided (author, assignee).
- **Risk result** (derived): the tier, the rule (id and label), the first matching changed path, and when unknown the missing fact.
- **Commit trailer lines and assignees** (cached with the PR's detail): the only new stored data, in the cached PR detail ([data-model.md](data-model.md)).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-F04-1** Unowned agent PRs older than 2 days fall to zero within four pilot weeks. (A pilot measure; the build proves the view lists them and that Assign owner, in #51, clears the badge.)

## Platform notes *(when GitHub and Azure DevOps differ)*

| | GitHub | Azure DevOps |
|---|---|---|
| Bot or app author | the account type is `Bot` (`dependabot[bot]`, a Copilot or Claude app); `author.kind` `bot` | a service account or an identity flagged as a container or service; `author.kind` `service` |
| Commit trailers | the PR's commits (`GET /pulls/{n}/commits`, up to 100), the message's trailer paragraph and signature lines | the PR's commits list; the list may truncate a message, and then trailers are `unknown` for that PR |
| Branch prefix, labels | `head.ref`, `labels` | `sourceRefName`, PR labels (tags) |
| Assignee | `assignees` on the PR | none on a PR; the epic stores an owner as a required reviewer or a tag (read side: question 2) |
| Linked work item | linked issues, closing keywords | `AB#` work items |
| Path rules | the PR's changed files | the PR's changed files |

A fact one platform lacks is `unknown` for that platform's PRs (the catalogue's `platforms` field), and the explanation says so.

## Backlog *(mandatory)*

| Issue | Slice | Milestone | ACs |
|---|---|---|---|
| #49 | Agent PR detection and accountable human | M1 | AC-F04-1.1, AC-F04-1.2, AC-F04-2.1 |
| #50 | Risk tiers from path rules, with the matching rule shown | M1 | AC-F04-3.1 |
| #51 | Assign owner on agent PRs (both platforms) | M2 | AC-F04-2.2, AC-F04-2.3 (not planned here) |
| none | The linked work item in the row and in provenance | none | AC-F04-3.2 (question 3) |
| none | The optional auto-close policy | none | AC-F04-2.4 (question 3) |

None of the issues states AC IDs in its body (they pre-date the IDs); the mapping is this spec's and is repeated in [tasks.md](tasks.md). #49 and #50 carry the `blocked` label for #35 and #31, which are built; the label is the coordinator's to clear.

## Out of scope

- **Assign owner, the Approve block for the accountable owner, and the auto-close proposal** (#51 and later): they write to a platform and need `actions` (F05).
- **Agent-specific review prompts** ([F09](https://github.com/wdonaldson/side-car/issues/10)).
- **The criteria editor** (F17): detection and risk rules are edited there; this feature adds none of its own screens beyond the Author column, the badge, the risk tag and the provenance section.
- **Rewriting the queue's views and scorer** (F02, F17 T015 and T016): this feature supplies facts; the queue reads them.
- **Detecting an agent from the diff's content or from PR text**: only the four kinds of evidence the epic lists.
- **Per-person rankings of who directs agents** (constitution VIII).

## Assumptions

- The criteria engine, catalogue, explainer, floors and the built-in `agent-detector` and `risk-tier` criteria F17 built are used as they are on `main`, with the small additive changes the plan lists (a provider stratum, four catalogue facts, one `then` field).
- The queue's cache adapter and views are being changed by another agent (F17 T015 and T016: the bridge provider and pack version 2). This plan edits neither `server/src/sections/ranking` nor `packs/builtin.json` until those merge; its ranking-side tasks are listed as blocked on them.
- One person per local install; "for <name>" resolves through the directory's linked identities, as the queue's "me" already does.
- Commit messages are read only for their trailer and signature lines; the extraction is deterministic and bounded.

## Open questions *(owner-only; each has a default the plan follows)*

1. **Are dependency bots "agents"?** The epic lists Dependabot and Renovate under detection rule 1 ("a bot or app author"), and the Unowned view lists agent PRs with no accountable human, so every dependency bump would be an unowned agent PR. *Recommendation (default)*: they are detected and named but typed `bot`, not `agent`: shown in the Author column as "Dependabot (bot)", not in the Unowned view, and not human. The detector's `then` gains an optional `type` (`agent` or `bot`, default `agent`); the pack's `agent.dependabot` and `agent.renovate` set `bot`. The owner can change a rule's type in Settings. Choosing "agent" instead needs no code change, only the pack default, and fills Unowned with dependency bumps.
2. **Risk when an earlier rule cannot be evaluated, and the accountable human on Azure DevOps.** (a) With a three-valued rule engine: if `risk.high` is `unknown` (a manifest could not be read inside the rate reserve) and `risk.medium` is true, saying "medium" could hide a high. *Recommendation (accepted)*: the tier is `unknown` unless the highest matching tier is at least as high as the tier of every unknown rule (D1: the highest matching tier wins, so rule order never lowers it); the tag says "not known: the content check could not read a manifest". (b) Azure DevOps has no assignee. *Recommendation*: until #51 settles the write convention, the accountable human on Azure DevOps is the author when a person, otherwise none (unowned); a required reviewer or tag is not read as an owner.
3. **Two acceptance criteria have no sub-issue.** AC-F04-3.2 (the linked work item in the row and in provenance) is a small slice over data the model already carries (`workItems`), and AC-F04-2.4 (the optional auto-close proposal) needs `actions` and F08's bulk flow. *Recommendation*: file AC-F04-3.2 as an M1 slice (size S) so it ships with this feature; leave AC-F04-2.4 until bulk actions exist. The PO files issues; this plan adds neither.
4. **Reading commit messages costs one more request per PR.** Trailers need the PR's commits (GitHub `pulls/{n}/commits`, Azure DevOps the commits list), one extra read per PR detail refresh inside the sync budget. *Recommendation*: accept it, bounded to the first 100 commits and read only when the head changes (the detail is cached by head). If the budget is short the trailer evidence is `unknown` and the branch, label and author rules still apply. Azure DevOps may truncate a message in the list: that is a verify-live item in the live check, with `unknown` as the fallback.

Clarifications resolved without the owner (recorded so they are not asked again): confidence breaks ties between detectors (FR-003); a person's PR with an agent trailer has an owner, the person (the epic's edge case, read both ways); an unknown never becomes `human`, `low` or "no owner" (ADR-0014 three-valued logic and F02 plan D5a); the rules are the `criteria` collection, so "each rule is a setting" and "overridable per scope" need no new settings key.

## Not in the epic, listed so they are not lost

- "A human pushes commits onto an agent's branch: the PR stays agent-authored and lists both" needs the commit authors, not only their trailers. v0.1 keeps the PR agent-authored (detection is by the evidence above and does not depend on who pushed last) and shows the accountable person; listing every contributor in the provenance section is a follow-up that would add a `commits.authors` fact.
- The queue already shows an agent author for any non-person account ("owner unknown"); detection replaces that reading with the typed one (human, bot, agent, unknown).
