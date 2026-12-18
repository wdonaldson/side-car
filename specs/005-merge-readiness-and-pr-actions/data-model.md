# Data Model: F05 Merge readiness and PR actions (M1)

**Spec**: [spec.md](spec.md) · **Plan**: [plan.md](plan.md)

M1 adds **no table and no migration**. Readiness is derived from the cached PR detail (F01) every time that detail changes, and is never stored. What changes is the platform-neutral model the connectors fill (three additive fields), one value type (`Readiness`) in `facts`, one field on the queue item in `packages/shared`, and the fact ids a provider fills. Nothing here holds a secret, a PR title, a comment or a check's output; check and policy names are shown as text and are never logged.

## The neutral model: what the connectors must say (contracts, additive)

The neutral model already carries `checks[].required`, `policies[]` (`kind`, `state`, `blocking`, `requiredPaths`), `reviewers[].required`, `votes[].stale`, `mergeable` and `workItems`. Three gaps are named in [plan.md P5](plan.md#p5-what-the-connectors-read-today-and-the-gaps); each is an additive, optional field, so existing connectors and fixtures stay valid.

### `PullRequestDetail.mergeRules` (new, optional)

What the connector could read of the rules for the PR's target branch. Absent means "an older cache row": readiness treats it as `unreadable` with the cause "not read yet".

| Field | Type | Meaning |
|---|---|---|
| `state` | `read` \| `partial` \| `unreadable` | `read`: every source of rules the platform has answered (a repository with no rules is `read` with nothing required). `partial`: one source answered and another could not (GitHub: rulesets answered, classic protection hidden from a non-admin token). `unreadable`: none answered |
| `cause` | `no-access` \| `not-found` \| `not-supported` \| `failed` (optional) | why, in the connectors' own error codes; shown as words, never as a message from the platform |
| `staleApprovalsDismissed` | boolean (optional) | the target branch dismisses approvals when new commits are pushed (GitHub "dismiss stale pull request approvals"; Azure DevOps "reset votes on push"); absent means not known |
| `upToDateRequired` | boolean (optional) | the platform requires the branch to be up to date before merge (GitHub strict required checks); absent means not known |
| `behind` | boolean (optional) | the head branch is behind its base: true when GitHub says BEHIND, false when the branch must be up to date and GitHub says every requirement is met, absent otherwise (GitHub says BLOCKED, not BEHIND, when something else blocks); read with `upToDateRequired` for the `upToDate` line |
| `threadResolutionRequired` | boolean (optional) | unresolved threads block the merge (GitHub required conversation resolution; Azure DevOps comment requirements); absent means not known |

### `PolicyRequirement` (existing; four optional fields added)

| Field | Type | Meaning |
|---|---|---|
| `approvalsRequired` | integer (optional) | on `min-reviewers`: how many approvals are required (GitHub `required_approving_review_count`; Azure DevOps `minimumApproverCount`) |
| `authorCounts` | boolean (optional) | on `min-reviewers`: whether the author's own vote counts (Azure DevOps `creatorVoteCounts`; GitHub: never) |
| `codeOwnerReview` | boolean (optional) | on `min-reviewers` (GitHub): a code owner's approval is required; not evaluated in M1 (see the approvals line) |
| `requiredReviewers` | `{ reviewerRef, login }[]` (optional) | on `required-reviewers` (Azure DevOps): who must approve, with the `requiredPaths` filter that already exists |

Rules: a policy with `blocking: false` is optional. `approvalsRequired` must be at least 1. Names (`login`) are text.

## `Readiness` (new value in `facts`; never stored)

Computed by `readinessOf(detail, context)` in `server/src/sections/facts/domain/readiness.ts`. `context` carries what is not in the PR detail: the accountable human (F04's fact, `unknown` until it exists) and the clock is not needed.

| Field | Type | Meaning |
|---|---|---|
| `state` | `ready` \| `not-ready` \| `unknown` | the section header; the rule is in [spec FR-010](spec.md#functional-requirements) |
| `lines` | `ReadinessLine[]` | ordered: `checks`, `approvals`, `threads`, `conflicts`, `owner`, `workItem`, then `draft` and `upToDate` when they apply |
| `blockers` | `string[]` | the ids of the gating lines that are not met or waiting, in order; empty when ready or unknown |
| `unknownBecause` | `{ line, cause }[]` | the lines that are not known and why, each cause one of a short fixed list (below) |

### `ReadinessLine`

| Field | Type | Meaning |
|---|---|---|
| `id` | `checks` \| `approvals` \| `threads` \| `conflicts` \| `owner` \| `workItem` \| `draft` \| `upToDate` | |
| `state` | `met` \| `not-met` \| `waiting` \| `unknown` | `waiting`: can still be met with no one acting (a required check running) |
| `gates` | boolean | true when a platform requirement makes this line count toward `ready` (D1); `owner` is never true, `workItem` only for a blocking Azure DevOps policy, `threads` only when resolution is required |
| `text` | string | the short words shown ("3 of 4 passed", "1 of 2", "none open"); built from counts and fixed phrases, never from PR text |
| `cause` | `UnknownCause` (optional) | present when `state` is `unknown` |
| `checks` | `{ name, state, required }[]` (optional, `checks` line) | each check by name; required ones first, then optional; `required` is `true`, `false` or `'unknown'` |
| `reviewers` | `{ name, kind, state }[]` (optional, `approvals` line) | required reviewers and code-owner teams with `approved`, `waiting`, `changes-requested` |
| `counts` | `{ have, need }` (optional, `approvals` line) | `need` is a number or `'unknown'` |

Check names, policy names and reviewer names are untrusted text: stored in the cache already, rendered as text, truncated at 120 characters, never logged.

### `UnknownCause` (a fixed list, each with its words)

| Cause | Words shown |
|---|---|
| `rules-unreadable` | the token cannot read this repository's branch rules |
| `rules-not-read` | merge rules not read yet |
| `not-computed` | the platform has not worked this out yet |
| `not-provided` | the platform does not say |
| `owner-not-known` | accountable human not known yet |
| `not-cached` | this PR has not been fully read yet |

## What `QueueItem` gains (`packages/shared`, additive)

| Field | Type | Meaning |
|---|---|---|
| `readiness` | `Readiness` (as a TypeBox schema) | what the column renders and what the row's `checks`, `approvals`, `openThreads` and `conflict` are derived from |
| `checks` | gains `'unknown'` | distinct from `'none'` (nothing required) |

The scorer and the views read `readiness.state` and the unknown-aware row fields; the rule "an unknown is never guessed in" is the one F02 already applies to the other unknown row fields.

## Facts filled (catalogue ids, no new fact in M1)

| Fact | Filled as |
|---|---|
| `readiness.ready` | `true` / `false` / `unknown` from `state` |
| `readiness.conflict` | the conflicts line: `true`, `false` or `unknown` |
| `readiness.mergeable` | the platform's own mergeability; `unknown` until computed |
| `checks.required` | `passing` / `failing` / `pending` / `none` over the required checks; `unknown` when the rules are not known |
| `checks.failingNames` | the required checks that fail, names as text |
| `approvals.count`, `approvals.required`, `approvals.remaining`, `approvals.changesRequested` | counted by the platform's rules; `required` and `remaining` are `unknown` when the need is not known |
| `workItem.linked` | `true` when a closing issue or work item is linked, else `false` |
| `readiness.autoMergeOn` | not filled in M1: `unknown` (M2, T-later) |

The retired ids leave the F17 queue bridge (`readiness.conflict`, `checks.required`, `readiness.ready`) in the same change that registers the provider; a parity test keeps view membership fixed while they move.

## Events and logs

M1 has no event and no Activity kind (it posts nothing). The provider logs under `prdash:facts:readiness`: counts by state and by cause once per read of the list, never a PR key's title or a check name.
