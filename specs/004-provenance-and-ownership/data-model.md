# Data Model: F04 Provenance and ownership

**Spec**: [spec.md](spec.md) · **Plan**: [plan.md](plan.md)

## What this feature reads, and what it writes

It **reads** the cached PR detail (author, labels, head ref, changed files, linked work items), the new assignees and trailer lines below, the directory's linked people, the criteria in force at the PR's scope, and the fact snapshot's lower strata (the file and content facts). It **writes** nothing to a platform. The only stored data it adds are two nullable columns on `pull_request` (owned by `storage`'s migration for `sync`). Detection and risk results are **derived on read**, like every fact: no table holds a verdict, so a rule change shows on the next evaluation with no backfill.

## Neutral PR model: two additive fields (`packages/contracts/src/source-connector.ts`, MINOR bump of the connector contract)

| Field | On | Type | Meaning |
|---|---|---|---|
| `assignees` | `PullRequest` | `readonly AccountRef[]` (optional) | The accounts the platform lists as assigned. **Absent means the platform cannot say** (Azure DevOps has no PR assignee); an empty list means it says there are none. |
| `commitTrailers` | `PullRequestDetail` | `readonly string[]` (optional) | The trailer and signature lines of the PR's commits, one per line, each at most 200 characters, at most 50 lines, de-duplicated, in commit order. **Absent means the commits could not be read** (a truncated Azure DevOps message, a budget stop); an empty list means they were read and carry none. |

Extraction (a pure function in `connectors/domain`, one for both platforms): from each commit message take (1) the lines of its last paragraph that look like `Token: value` where the token is letters and hyphens (`Co-Authored-By`, `Signed-off-by`, `Generated-by`), and (2) any line that begins "Generated with" or "Authored by an agent" (the signatures agents add). Nothing else of the message is kept. Untrusted text: stored as data, never logged, matched only by literal `containsAny`.

## `pull_request`: two nullable columns (migration owned by `sync`)

| Column | Type | Rule |
|---|---|---|
| `assignees` | TEXT (JSON array of `{platformUserId, login, displayName?, kind}`) or NULL | NULL = not known; `[]` = none. |
| `commit_trailers` | TEXT (JSON array of strings) or NULL | NULL = not read; `[]` = read, none. |

Rows cached before the migration hold NULL, so both facts are `unknown` until the PR is read again. Sync marks one full re-read of the open PRs once (a cursor row named `provenance`, the way `store-failures` did for #592), so the installed app does not wait for each PR to change.

## Catalogue changes (`criteria/domain/catalogue.ts`; `FACT_CATALOG_VERSION` stays 1.0.0: `check:contracts` counts a change to that constant as breaking; the additions are additive)

| Fact | Type | Section | Stratum | Origin | Why |
|---|---|---|---|---|---|
| `author.accountKind` | enum `person` · `service` · `bot` | facts | 0 | platform | what the platform says the author account is; the detectors' and the accountable-human rule's input |
| `assignees` | ref[] | facts | 0 | platform | the assigned accounts' logins; `unknown` where the platform has none |
| `author.agentRule` | ref | facts | 1 | derived | the id of the detector that decided the agent name (AC-F04-1.1 "the rule that matched") |
| `risk.matchedPath` | string | facts | 2 | derived | the first changed path that matched the rule, for "shown with its path" (AC-F04-3.1) |

The existing `commits.trailers`, `headBranch`, `labels`, `author.login`, `author.type`, `author.agentName`, `author.accountableHuman`, `risk.tier` and `risk.ruleMatched` are unchanged. `author.type`'s enum stays `human`, `bot`, `agent`. The owner section of the stratum-0 platform facts this feature fills (`platform`, `repo`, `baseBranch`, `headBranch`, `labels`, `isDraft`, `createdAt`, `author.login`, `author.accountKind`, `assignees`, `commits.trailers`) is recorded as `facts`, because `sync` (tier 3) may not depend on `criteria` and a provider needs the catalogue (plan D3).

## Criteria schema: one optional field (`criteria/domain/schema.ts`; `CRITERIA_SCHEMA_VERSION` 1.1.0 to 1.2.0, additive)

`agent-detector` `then`: `{ agent: string, confidence: number, type?: 'agent' | 'bot' }`. `type` defaults to `agent`. Existing stored criteria stay valid. The pack's `agent.dependabot` and `agent.renovate` set `type: 'bot'` (question 1), in the pack-version-2 follow-up after F17 T016.

## Fact providers (the code extension point, ADR-0013, registered in `server/src/fact-providers.ts`)

| Provider id | Section | Stratum | Fills | Reads |
|---|---|---|---|---|
| `facts.pr` | facts | 0 | `platform`, `repo`, `baseBranch`, `headBranch`, `labels`, `isDraft`, `createdAt`, `author.login`, `author.accountKind`, `assignees`, `commits.trailers` | the PR cache |
| `facts.provenance` | facts | 1 | `author.type`, `author.agentName`, `author.agentRule`, `author.accountableHuman` | stratum 0 facts; `agent-detector` criteria at the PR's scope; the directory |
| `facts.risk` | facts | 2 | `risk.tier`, `risk.ruleMatched`, `risk.matchedPath` | stratum 0 and 1 facts (files, content); `risk-tier` criteria at the PR's scope |

`facts.files` and `facts.content` (built) stay stratum 1. A provider that declares a stratum above 0 is given a read-only view of the facts of the lower strata (a contract addition, plan D2).

## Derived values (pure functions in `facts/domain`)

**`author.type`** (`provenance.ts`): evaluate the enabled `agent-detector` criteria (the engine's `evaluateSync('agent-detector', snapshot)`), then

1. a detector is `true`: pick the one with the highest `then.confidence` (ties: the earlier in the criteria's order); `author.agentName` is its `then.agent`, `author.agentRule` its id, `author.type` its `then.type` (`agent` or `bot`);
2. no detector is `true` and at least one is `unknown`: `unknown`;
3. all detectors `false` (or none enabled) and `author.accountKind` is `person`: `human`; `bot` or `service`: `bot` with no agent name;
4. `author.accountKind` unknown: `unknown`.

**`author.accountableHuman`** (`provenance.ts`), only for `author.type` `agent` (otherwise the fact is not set, so a human PR says nothing):

1. `author.accountKind` is `person`: the author;
2. else the first assignee that is a person (an assignee's kind comes from the cached account; a login ending `[bot]`, a team, or a service account is not a person);
3. else, when `assignees` is known (an empty list or no person in it) and the platform has assignees: empty (**unowned**);
4. else (`assignees` unknown, or the platform has none): on Azure DevOps empty (question 2), on GitHub `unknown`.

The value is a `ref`: the directory person id when the account is linked to a person, otherwise `acct:<sourceId>:<platformUserId>`; the API resolves the display name for "for <name>".

**`risk.tier`** (`risk.ts`): evaluate the enabled `risk-tier` criteria. The **highest** `then.tier` among the criteria that are `true` is the tier (D1: the order of the criteria never lowers it), and `risk.ruleMatched` is the first criterion in order at that tier, unless some criterion was `unknown` and its `then.tier` is higher than that tier, in which case the tier is `unknown` (question 2). One rule serves the queue and the PR view: ranking's `resolveTier` is retired for it. No `true` and any `unknown`: `unknown`. No `true` and all `false`: `unknown` ("no risk rule applies"). `risk.ruleMatched` is the matched criterion's id; `risk.matchedPath` is the first `file.path` in the trace the engine's `explain` returns for that criterion (omitted when the rule matched on content, not on a path). The risk-tier floor (code) is applied by the engine after the criteria, as ADR-0014 says; the AI input is never read.

## Settings

No new settings key. Detection and risk rules are items of the `criteria` collection (`kind` `agent-detector` and `risk-tier`), resolved through the scope cascade (Global, project, repo) like every criterion; their parameters (`prefixes`, `labels`, `paths`) are the criterion's `params`.

## Events and Activity

None added. A change to a rule is a criteria version (F17's history), already an Activity entry. Detection and risk are not recorded per PR.

## Retention and privacy

Trailer lines and assignees are cached with the PR and deleted with it (the cache's existing retention). No commit message text beyond the extracted lines is stored, and none is logged. A credential never appears here.
