# Criteria fact catalogue

Catalogue version 1.0.0. **Generated** from `server/src/sections/criteria/domain/catalogue.ts` by `npm run gen:facts`; do not edit by hand. A criterion reads these facts ([ADR-0014](adr/0014-criteria-engine.md), [F17](../specs/017-configurable-views-and-criteria/spec.md)).

To add a fact: define it in the catalogue (type, origin, stratum, owner section, platforms, an example), have the owning section's provider declare and fill it, run `npm run gen:facts`. A fact is deprecated by marking it, never removed. A fact no provider fills yet is `unknown` in every criterion.

Origin: `platform` (read from the platform), `derived` (computed from other facts), `criteria` (defined by a criterion, such as the risk tier), `ai` (quarantined: never in a fast path, bulk pre-filter, risk tier or agent detector). Stratum: a criterion that defines a fact may use only facts of a lower stratum.

## Owned by `agent-runner`

| Fact | Type | Origin | Stratum | Platforms | Notes | What it is |
|---|---|---|---|---|---|---|
| `ai.highestSeverity` | enum: high, medium, low | ai | 4 | GitHub, Azure DevOps |  | The highest severity among open AI findings. |
| `ai.openFindings` | int | ai | 4 | GitHub, Azure DevOps |  | AI findings not yet dismissed or posted. |
| `ai.raised` | bool | ai | 4 | GitHub, Azure DevOps |  | AI findings raised the PR in the queue. |
| `ai.state` | enum: findings, none, not-run, skipped | ai | 4 | GitHub, Azure DevOps |  | What the AI review found: findings, none, not run, or skipped. Never "clean". |

## Owned by `conversations`

| Fact | Type | Origin | Stratum | Platforms | Notes | What it is |
|---|---|---|---|---|---|---|
| `mentions.unansweredOfViewer` | int | derived | 1 | GitHub, Azure DevOps | per viewer | Mentions of you you have not answered. |
| `threads.unresolved` | int | derived | 1 | GitHub, Azure DevOps |  | Review threads not yet resolved. |
| `threads.waitingOnViewer` | int | derived | 1 | GitHub, Azure DevOps | per viewer | Threads where the next reply is yours. |

## Owned by `directory`

| Fact | Type | Origin | Stratum | Platforms | Notes | What it is |
|---|---|---|---|---|---|---|
| `author.isViewer` | bool | derived | 1 | GitHub, Azure DevOps | per viewer | You are the author. |
| `author.team` | ref | derived | 1 | GitHub, Azure DevOps |  | The team the author belongs to. Needs a credential that can read teams. |

## Owned by `facts`

| Fact | Type | Origin | Stratum | Platforms | Notes | What it is |
|---|---|---|---|---|---|---|
| `assignees` | ref[] | platform | 0 | GitHub only |  | The logins of the accounts assigned to the PR. Unknown where the platform has no assignee (Azure DevOps). |
| `author.accountKind` | enum: person, service, bot | platform | 0 | GitHub, Azure DevOps |  | What the platform says the author account is: a person, a service account or a bot. The input of the agent detectors and of the accountable-human rule. |
| `author.accountableHuman` | ref | derived | 1 | GitHub, Azure DevOps |  | The person accountable for an agent PR. Empty for an unowned agent PR. |
| `author.agentName` | string | derived | 1 | GitHub, Azure DevOps |  | The agent that wrote the PR, when the author type is agent. |
| `author.agentRule` | ref | derived | 1 | GitHub, Azure DevOps |  | The id of the agent-detector criterion that decided the agent name. |
| `author.login` | string | platform | 0 | GitHub, Azure DevOps |  | The login of the PR author. |
| `author.type` | enum: human, bot, agent | derived | 1 | GitHub, Azure DevOps |  | Who wrote the PR: a person, a bot such as Dependabot, or a coding agent. Set by the agent-detector criteria. |
| `autoClose.in` | duration | derived | 1 | GitHub, Azure DevOps |  | Time until an unowned agent PR auto-closes. |
| `baseBranch` | string | platform | 0 | GitHub, Azure DevOps |  | The branch the PR merges into. Matched with glob. |
| `commits.trailers` | string | platform | 0 | GitHub, Azure DevOps |  | The trailer lines of the PR commits (for example Co-Authored-By), each led by a newline, so a literal that starts with a newline matches at the start of a line only. Matched with containsAny on literal text. |
| `content.ciConfigChanged` | bool | derived | 1 | GitHub, Azure DevOps |  | The PR changes a CI workflow or its permissions. |
| `content.flags` | string[] | derived | 1 | GitHub, Azure DevOps |  | The codes of every content-check flag raised (install-script, lockfile-without-manifest, binary, generated, ci-config, secret-like). |
| `content.newDependencies` | int | derived | 1 | GitHub, Azure DevOps |  | Dependencies the PR adds to a manifest. |
| `content.newInstallScripts` | bool | derived | 1 | GitHub, Azure DevOps |  | The PR adds or changes an install or postinstall script in a manifest. |
| `createdAt` | int (ms) | platform | 0 | GitHub, Azure DevOps |  | When the PR was opened, UTC milliseconds. |
| `fastPath.eligible` | bool | criteria | 3 | GitHub, Azure DevOps |  | The fast-path criterion matches and no floor refuses. AI findings can only remove a PR from it. |
| `file.kind` | enum: source, test, docs, generated, lockfile, manifest, ci-config, install-script, binary, migration | derived | 1 | GitHub, Azure DevOps | per file | What a changed file is, from path rules. Per file: use inside anyFile, allFiles or noFile. |
| `file.lines` | int (lines) | derived | 1 | GitHub, Azure DevOps | per file | Lines added plus deleted in one file. Per file. |
| `file.path` | string | derived | 1 | GitHub, Azure DevOps | per file | The path of one changed file. Per file: use inside anyFile, allFiles or noFile. Matched with glob. |
| `file.status` | enum: added, modified, removed, renamed | derived | 1 | GitHub, Azure DevOps | per file | What the PR does to one changed file. Per file. |
| `files` | file-list | derived | 1 | GitHub, Azure DevOps |  | The files the PR changes. Test them with anyFile, allFiles or noFile and the file.* facts. |
| `headBranch` | string | platform | 0 | GitHub, Azure DevOps |  | The branch the PR comes from. Matched with glob. |
| `isDraft` | bool | platform | 0 | GitHub, Azure DevOps |  | The PR is a draft. |
| `labels` | string[] | platform | 0 | GitHub, Azure DevOps |  | The labels on the PR (GitHub labels, Azure DevOps tags). |
| `owners` | ref[] | derived | 1 | GitHub, Azure DevOps |  | The owners of the files the PR changes. |
| `ownership.ownedFiles` | int | derived | 1 | GitHub, Azure DevOps | per viewer | How many changed files you own. |
| `ownership.viewerOwns` | bool | derived | 1 | GitHub, Azure DevOps | per viewer | You, or a team you are in, own at least one changed file. |
| `platform` | enum: github, ado | platform | 0 | GitHub, Azure DevOps |  | Where the PR lives: GitHub or Azure DevOps. |
| `readiness.autoMergeOn` | bool | derived | 2 | GitHub, Azure DevOps |  | Auto-merge is enabled on the PR. |
| `readiness.conflict` | bool | derived | 2 | GitHub, Azure DevOps |  | The PR has a merge conflict. |
| `readiness.mergeable` | bool | derived | 2 | GitHub, Azure DevOps |  | The platform says the PR can be merged. |
| `readiness.ready` | bool | derived | 2 | GitHub, Azure DevOps |  | What the platform would need to merge it: every requirement it has is met. Unknown when the rules for the branch cannot be read. |
| `relations.blocksCount` | int | derived | 1 | GitHub, Azure DevOps |  | How many other PRs wait on this one. |
| `relations.isStackBase` | bool | derived | 1 | GitHub, Azure DevOps |  | Other PRs in a stack are based on this one. |
| `repo` | string | platform | 0 | GitHub, Azure DevOps |  | The repository as org/name (GitHub) or project/name (Azure DevOps). Matched with glob. |
| `risk.matchedPath` | string | derived | 2 | GitHub, Azure DevOps |  | The first changed path that matched the risk rule. Absent when the rule matched on content, not on a path. |
| `risk.ruleMatched` | ref | criteria | 2 | GitHub, Azure DevOps |  | The id of the risk-tier criterion that set the tier. |
| `risk.tier` | enum: high, medium, low | criteria | 2 | GitHub, Azure DevOps |  | The highest tier any matching risk-tier criterion gives, whatever the order of the rules. AI never sets or lowers it. |

## Owned by `metrics`

| Fact | Type | Origin | Stratum | Platforms | Notes | What it is |
|---|---|---|---|---|---|---|
| `team.p75` | duration | derived | 1 | GitHub, Azure DevOps |  | The team p75 time to first review. Unknown until the team has history. |
| `wait.onViewer` | duration | derived | 1 | GitHub, Azure DevOps | per viewer | How long the PR has waited on you, in business hours. |
| `wait.vsSla` | ratio | derived | 1 | GitHub, Azure DevOps | per viewer | The wait divided by the review SLA. |
| `wait.vsTeamP75` | ratio | derived | 1 | GitHub, Azure DevOps | per viewer | The wait divided by the team p75 pickup time. Over 1 is past the p75. Unknown for a team with no p75 yet. |

## Owned by `review`

| Fact | Type | Origin | Stratum | Platforms | Notes | What it is |
|---|---|---|---|---|---|---|
| `review.allFilesViewed` | bool | derived | 1 | GitHub, Azure DevOps | per viewer | You have viewed every changed file at its current content. |

## Owned by `sync`

| Fact | Type | Origin | Stratum | Platforms | Notes | What it is |
|---|---|---|---|---|---|---|
| `age` | duration | derived | 0 | GitHub, Azure DevOps |  | Time since the PR was opened. |
| `approvals.changesRequested` | bool | platform | 0 | GitHub, Azure DevOps |  | A reviewer has requested changes. |
| `approvals.count` | int | platform | 0 | GitHub, Azure DevOps |  | Approvals the PR has. |
| `approvals.remaining` | int | platform | 0 | GitHub, Azure DevOps |  | Approvals still needed to meet the requirement. |
| `approvals.required` | int | platform | 0 | GitHub, Azure DevOps |  | Approvals branch protection or branch policy requires. |
| `approvals.viewerApprovalStale` | bool | platform | 0 | GitHub, Azure DevOps | per viewer | You approved, then the PR changed after your approval. |
| `approvals.viewerIsLastRequired` | bool | platform | 0 | GitHub, Azure DevOps | per viewer | You are the last approval the PR needs. |
| `checks.failingNames` | string[] | platform | 0 | GitHub, Azure DevOps |  | The names of the required checks that fail. |
| `checks.required` | enum: passing, failing, pending, none | platform | 0 | GitHub, Azure DevOps |  | The state of the required checks: GitHub required status checks, Azure DevOps policies. none: nothing is required. |
| `event.backfill` | bool | platform | 0 | GitHub, Azure DevOps |  | The event comes from a backfill of old PRs, not from something that just happened. |
| `event.forcePush` | bool | platform | 0 | GitHub, Azure DevOps |  | The event was a force push. |
| `event.kind` | enum: pr.opened, pr.pushed, review.requested | platform | 0 | GitHub, Azure DevOps |  | The event that triggered an auto-review rule. |
| `reviewers.nudgeCount` | int | platform | 0 | GitHub, Azure DevOps | per viewer | How many times someone nudged you about this PR. |
| `reviewers.rerequestCount` | int | platform | 0 | GitHub, Azure DevOps | per viewer | How many times a review was requested of you again. |
| `reviewers.teamRequested` | bool | platform | 0 | GitHub, Azure DevOps | per viewer | A team you are in is a requested reviewer. |
| `reviewers.viewerRequested` | bool | platform | 0 | GitHub, Azure DevOps | per viewer | You, or a team you are in, are a requested reviewer. |
| `size.files` | int | platform | 0 | GitHub, Azure DevOps |  | The number of files the PR changes. |
| `size.linesChanged` | int (lines) | platform | 0 | GitHub, Azure DevOps |  | Lines added plus lines deleted. |
| `size.overBudget` | bool | platform | 0 | GitHub, Azure DevOps |  | More changed lines than the size budget setting for the PR scope. |
| `workItem.isIncident` | bool | platform | 0 | Azure DevOps only |  | The linked work item is an incident. GitHub has no such field: unknown there. |
| `workItem.linked` | bool | platform | 0 | GitHub, Azure DevOps |  | The PR is linked to a work item or a closing issue. |
| `workItem.priority` | int | platform | 0 | Azure DevOps only |  | The linked work item priority, 1 the most urgent. GitHub has no such field: unknown there. |
| `workItem.tags` | string[] | platform | 0 | Azure DevOps only |  | The tags of the linked work item. |
