---
name: prdash-connectors
description: Use when writing or changing GitHub or Azure DevOps API code in side-car - the connectors, the platform-neutral PR model, sync, polling, rate limits, CODEOWNERS or ADO branch policies.
---

# GitHub and Azure DevOps connectors

- **One contract.** Both connectors implement `packages/contracts/src/source-connector.ts` (the `connectors` section implements it) and map to its neutral types (`PullRequest`, `Thread`, `Comment`, `Check`, `Reviewer`, `Vote`, `Iteration`, `WorkItemLink`). Feature code never imports a platform client. Add a concept to the contract first, in its own PR, with contract tests.
- **Both platforms.** A new capability lands for both, or the spec says why one can't, and the neutral field is optional.
- **Fixtures, not live calls, in tests.** Record responses with secrets scrubbed into the mock platforms' recorded fixtures (`mocks/github`, `mocks/ado`). Live-API contract tests are opt-in and never part of `npm run ci`.
- **Rate limits.**
  - GitHub: prefer GraphQL; read `rateLimit { cost remaining resetAt }`; honour secondary limits with backoff.
  - ADO: honour `Retry-After` and `X-RateLimit-*`.
  - Each source has a budget; sync degrades to "partial" and never fails the whole app.
- **Incremental sync.** Use `updated` cursors and `minTime`. Write change events only for real changes; deduplicate by platform ID plus the updated timestamp.
- **GitHub search scopes** (checked live on github.com, 2026-12-17, read-only, outside CI; #308). Several `repo:` qualifiers, several `user:` qualifiers (an organisation works with `user:`), and `user:` mixed with `repo:` are ORed, in groups of four too (the connector's `SCOPES_PER_QUERY`); `@me` (`author:@me`, `involves:@me`) is ANDed with the scope group; the `updated:>=<ISO time>Z` cursor is accepted. Not checked live, so treat as the documented behaviour: `team-review-requested:`, GitHub Enterprise Server, and organisations that enforce SAML SSO.
- **Azure DevOps limits** (what the connector reads, and what that costs):
  - *Change hints*: a poll reads the PR list by status and `minTime`, then two reads per open PR for its last change (newest iteration and threads). A PR closed before the cursor is not read again, so a late comment on it is missed.
  - *Outdated threads* are derived: a thread on a file, written on an iteration before the latest, is outdated when a later iteration changed that file. That costs one `iterations/{n}/changes?$compareTo={n-1}` read per iteration after the oldest such thread's (at most 20, then a warning and the older threads stay "not outdated"), and nothing when every thread is on the latest iteration.
  - *External statuses* (`pullRequests/{id}/statuses`) become checks that are not required; the policy's own build check stays separate.
  - *Vote times* come only from the vote's system thread. Without one, `votedAt` is the PR's creation time (a lower bound, never the time of the read) and the vote is not called stale; the cache has no flag for "time unknown", so a consumer must not treat an Azure DevOps vote time as exact.
  - Additions and deletions per file are 0 (the API has none), and credentials are personal access tokens. Security groups are listed through the Graph API (next entry).
- **Azure DevOps security groups** come from the Graph API, which the hosted service keeps on its own host (`vssps.dev.azure.com`) and which needs a PAT with the identity read scope. `listTeams` lists a project's teams, then its other security groups (`kind: 'group'`, `[Project]\\Group`) with the people directly in them; a nested group is not expanded. `getIdentity` sets `groupsReadable` from one read of the Graph API, so a PAT without the scope says so (the Sources panel and the directory name what degrades) and the groups are left out, never a sync failure. Azure DevOps Server has no Graph: nothing is asked and `groupsReadable` is absent.
- **Code ownership.**
  - GitHub CODEOWNERS: the last matching rule wins, and team membership comes from the API.
  - ADO: required-reviewer policies matched by path filter, with group membership resolved.
- **Posting** (comments, votes, merges) only happens from a user action ([ADR-0004](../../docs/adr/0004-never-auto-post.md)). The connector method takes an explicit `actionId` from the UI request, so nothing can post without one.
- **Credentials** come from the `credentials` section (declared in `sections.json`; its code lands with F12) per scope. Never read env vars or files directly.

Platform mapping table: [docs/architecture.md](../../docs/architecture.md#platform-differences-the-model-hides).
