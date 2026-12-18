# Criteria guide: detection and risk rules

A criterion is a small rule the app reads, shows and lets you edit ([ADR-0014](adr/0014-criteria-engine.md)). This page covers the two kinds that decide who wrote a PR and how risky it is. The facts a rule may read are in the [catalogue](criteria-facts.md), which is generated from the code.

## Agent detectors (`kind: agent-detector`)

A detector says "this PR was written by an agent" when its condition holds. Its `then` block names what it found:

| Field | Meaning |
|---|---|
| `agent` | The name shown ("Claude", "Copilot"). Required. |
| `confidence` | A number from 0 to 1. When several detectors match, the highest wins; a tie goes to the one listed first. Required. |
| `type` | `agent` (the default) or `bot`. A detector that finds an automation account, such as a dependency updater, sets `bot`, so the PR is not treated as one an owner must stand behind. Existing detectors without it keep meaning `agent`. |

How the answer is formed: if any enabled detector holds, the winner sets the author type, the agent name and `author.agentRule` (the detector's id). If none holds but one could not be checked, the author type is `unknown`. If every detector was checked and none held, the PR is `human` when the account is a person, `bot` when it is a bot or service account, and `unknown` when the account kind is not known.

Facts useful to detectors: `author.login`, `author.accountKind` (person, service or bot, as the platform says), `headBranch`, `labels`, `assignees` (GitHub only; on Azure DevOps it is `unknown`) and `commits.trailers`. `commits.trailers` is the trailer lines of the PR's commits, one per line and each starting on its own line, so a value such as a newline followed by `Co-Authored-By: Claude` matches a trailer and not a mention in the middle of a line (the built-in `agent.claude-trailer` rule does this).

## Risk rules (`kind: risk-tier`)

A risk rule sets `then.tier` (`low`, `medium` or `high`) and may carry a `then.rule` name shown to people. The PR's tier is the highest tier any matching rule gives, whatever the order. Nothing matching is `unknown`, never `low`, and a rule that could not be checked and could set a higher tier makes the answer `unknown`. The first matching rule at the winning tier is `risk.ruleMatched`.

`risk.matchedPath` is the first changed file the winning rule matched on. A rule written over the file list (a path glob) names its file. A rule that matched on content, such as a CI configuration change, names none, so the app takes the path from a path condition of the same rule that also held, or from the first other rule at that tier that matched on a path; when none did, the path is `unknown`. A file that was renamed counts under both its old and its new path.

The built-in rules are `risk.high` (sensitive paths such as `**/auth/**`, `**/payments/**` and `.github/workflows/**`, a CI configuration change or a new install script), `risk.medium` (source, manifest or migration files changed) and `risk.low` (only docs, tests, lockfiles or generated files changed). Their path lists are the rules' `paths` parameter: change them for your repositories at the repository, project or global level, like any other criterion.

## What the app never does with these

No AI output can set a detector or a risk rule (the catalogue marks AI facts as quarantined), and the fast path and bulk approve refuse a PR whose risk or author type is `unknown`.
