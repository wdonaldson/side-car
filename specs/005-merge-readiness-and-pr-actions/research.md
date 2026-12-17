# Research: GitHub's own merge state (T004, question D5)

**Question.** Can the connector learn what a PR needs before it merges from GitHub's GraphQL, with a token that has no admin rights, instead of inferring it from branch protection (which hides itself from a non-admin token)? Wanted: each check's "is required" flag for this PR, `reviewDecision`, `mergeStateStatus`, `autoMergeRequest`.

**Answer: yes. D5 is adopted** (the owner approved it on this evidence). The connector reads the flag.

## What was tried

| Where | What | Result |
|---|---|---|
| The documented schema (docs.github.com GraphQL reference, 2026-12) | `CheckRun.isRequired` and `StatusContext.isRequired`, each with `pullRequestId` and `pullRequestNumber` ("whether this is required to pass before merging for a specific pull request"); `PullRequest.reviewDecision`, `.mergeStateStatus`, `.mergeable`, `.autoMergeRequest` | Present. None carries a permission note. |
| A live read, read-only, against a public repository where the token has no admin rights (the owner ran it) | `isRequired(pullRequestNumber: <the PR's own number>)` on each `CheckRun` of the head commit's `statusCheckRollup`; `reviewDecision`; `mergeStateStatus` | `isRequired` was true for the three build jobs and false for the rest. `reviewDecision` and `mergeStateStatus` came back. Nothing was written. |
| The GitHub mock (T001) | The same fields, worked out from the protection and rulesets on the base branch, whether or not REST shows them | Matches `mocks/scenarios/readiness.expected.json` for every GitHub PR of the readiness scenario. |

The live check names no account and no organisation here by design. The mock's shapes for `commits`, `statusCheckRollup`, `contexts`, the enum values and `AutoMergeRequest` were written from memory of the reference (the schema note in `mocks/github/src/graphql-schema.ts` says so); the live read agreed with them on the fields it touched.

## What it costs

- No extra request per PR. The fields ride on the PR detail query that already runs per PR (the query's first page only: `@include(if: $withState)`); the threads' later pages do not repeat them. A head commit with more than a hundred checks costs one more query per further hundred (up to five pages, then a warning).
- The rate-limit cost stays one point per query, as GitHub gives it.

## What it cannot say

1. **A required check that has not reported has no flag.** The rollup only lists checks that exist on the head commit. A check the branch requires but no workflow has started is named only by the protection or ruleset, which a non-admin token cannot read for classic protection. `mergeStateStatus` is the cue (`BLOCKED` with every flagged check passing means something unseen blocks the PR); the readiness function treats that as not known, never as met. This is why the REST reads stay, and why T003 keeps `partial` and `unreadable`.
2. **The count of required approvals.** `reviewDecision` gives `APPROVED`, `CHANGES_REQUESTED`, `REVIEW_REQUIRED` or null (no review required), not the number. The number still comes from a ruleset (readable) or classic protection (admin only). When it is not readable, approvals stay `unknown` with the decision as supporting evidence only (T003, T008).
3. **Code-owner and thread-resolution settings.** Not in the flag; still from the rules reads.
4. **Whether the PR is behind its base.** `mergeStateStatus: BEHIND` says it; the mock does not model it (no scenario field), so it has no fixture yet.
5. **A server that does not know the fields** (an older GitHub Enterprise Server). The whole detail query would be refused, so the connector asks again without the merge-state fields and logs `github.mergestate.unavailable`; the REST reads then decide, as before.

## Gotchas the code carries

- **`isRequired` needs the PR's own number** (`pullRequestNumber: $number`). With another number, or with no argument, every check reads as not required, which looks like a PR with nothing to wait for. A `StatusContext` needs the same argument. The test `github-merge-state.test.ts` asserts the query sends it.
- **A null `statusCheckRollup` means no check has reported on the head commit.** It does not mean the rules are unknown. A PR in a repository with no CI has none; the connector reads that as "no checks", not as unreadable.
- The flag is about the head commit it was read on. An answer whose head differs from the head the REST reads saw (a push between the two) is ignored.

## What the connector does with it (this PR)

- `checks[].required` comes from GitHub's flag when it answered for that check, otherwise from the REST requirements read as before. A check the protection names and GitHub flags not required is optional.
- The "Required status checks" policy lists the required names that exist (flagged) plus those only the protection names.
- The merge state (`reviewDecision`, `mergeStateStatus`, `autoMerge`, head, flags, whether paging was complete) is read into the connector's internal result for T003 (which sets `mergeRules` and its `read`, `partial` or `unreadable` state, using `mergeStateStatus` to decide whether an unreported required check can exist) and T008.

## Follow-ups

- T003 composes `mergeRules` from this and the REST reads: `read` when the rules endpoints answered, or when protection is hidden but `mergeStateStatus` is `CLEAN`, `UNSTABLE` or `HAS_HOOKS` (GitHub itself says every requirement is met, so no unreported required check exists); otherwise `partial` or `unreadable` with the cause.
- Add `BEHIND` to the mock when the case matters (the "up to date" rule).
