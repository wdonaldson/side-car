# Live check of the GitHub connector (T054, #578)

Tests never call a live platform (ADR-0022), so what the mocks cannot prove is checked by hand, once, with a read-only credential, and written down. This is not run in CI. The `repo:`, `user:`, their mixes, `@me` and the `updated:>=` cursor were checked on github.com on 2026-12-17 and are recorded in the F01 spec (#308); they are not repeated here.

What this check adds: `team-review-requested:` (the account used then had no teams), GitHub Enterprise Server, SAML single sign-on organisations, the lower bound on push times for a revision, and a review thread of more than 100 comments. Azure DevOps has its own section at the end.

## Rules for every part

- Reads only. The connector sends GET requests and GraphQL queries (`client.ts` sends a `POST` only when it carries a query, and no query in `adapters/github/` is a mutation), and it implements no write action. Confirm that again before a run: `grep -rn "mutation" server/src/sections/connectors/adapters/github` must find nothing, and the mock's write log must stay empty in the test suite (`sync-both-platforms.test.ts`).
- The credential is a reference, never a value: a `cli-login` credential (`gh`, optionally a host) or a token file. The token is not typed, printed, copied into a note or stored by this check. No log line, reply or file of the data folder may contain it (AC-F12-1.2); search the data folder for the first 8 characters of the token at the end and expect nothing.
- A temporary data folder: `PRDASH_HOME=$(mktemp -d) npm start`. Delete it at the end.
- Limit the source to the repositories named for the part. Add the source, then exclude every other repository node (`POST /api/v1/sources/exclusion` with `{ id, key, excluded: true }` for each) and look at `GET /api/v1/sources` before the first Sync now: only the named repositories may be included. Adding a source lists the repository names the account can see (names and access only, no pull requests); stop and ask if that is not acceptable for the account.
- Record only counts, totals, timings and differences from the mock, in the table at the end. No names of people, accounts or organisations, no titles, no recorded payloads.
- A step the account cannot show (no teams, no SSO organisation, no Enterprise Server) is marked "not run" with the reason, not skipped silently.

## Setup (github.com)

1. Start the app with a temporary data folder as above. The launch token is in `<data folder>/run/token`; send it as the cookie `prdash_token_<port>` (the port the app listens on) on each request below.
2. Add the credential: `POST /api/v1/credentials` with `{ "name": "live check", "scopeRef": "<source id>", "purpose": "api", "kind": "cli-login", "locator": "gh" }`. The source id for github.com is `gh:github.com` (the response of the add below says it).
3. Add the source: `POST /api/v1/sources` with `{ "platform": "github", "edition": "github.com", "url": "https://github.com" }`. Expect `identity.login` in the reply (the account the token belongs to).
4. Exclude all but the one repository under test, as in the rules.
5. Before and after each Sync now, read the account's allowance: `gh api rate_limit --jq '.resources | {core: .core.used, graphql: .graphql.used, search: .search.used}'`. The difference is the request total of the step (this is the only call that is not the app's).
6. `POST /api/v1/sync/now`, then `GET /api/v1/sync/status` until `state` is `synced`. The cycle's duration and `api_calls` are in the data folder: `sqlite3 -readonly <data folder>/review-queue.db "select started_at, finished_at, state, prs_changed, events, api_calls from sync_cycle order by started_at"`.

## 1. Teams: `team-review-requested:`

Needs a token that can read an organisation's teams and a pull request in a repository of that organisation with a review requested from a team the account belongs to.

1. Request a review from the team on the pull request (a person does this in the browser; the check itself never writes).
2. Sync now. Expect the pull request in the queue with the reason "team review requested", the team's name in the reason, and no more than one search query per `SCOPES_PER_QUERY` scopes.
3. Remove the account from the team or the request from the pull request; the next Sync now must drop the reason.
4. A token without the `read:org` scope: expect the discovery of teams to say `github.teams.denied` in the log and the sync to finish `synced`, not `failed`.

Expected from the mock: the same results (`connectors/test/github-reads.test.ts`). Record any difference in what the query syntax accepts.

## 2. SAML single sign-on organisations

Needs an organisation that enforces SAML SSO and a token that is not yet authorised for it.

1. Add the source with the unauthorised token. Expect the organisation to appear with its access marked as needing sign-on (`sso-required`), not as an error of the whole source, and the other scopes to sync.
2. Include a repository of that organisation and Sync now: expect the source to report `partial` or the scope to be skipped with the reason "no access", never `synced` with the pull requests missing and no word about it.
3. Authorise the token for the organisation (a person does this in the browser) and Sync now again: the scope reads normally.

## 3. GitHub Enterprise Server

Needs a server, an account on it, and a read-only token (or `gh` signed in to it). Edition `ghes`, host given as `url`; use the credential `gh <host>`.

1. Steps 2 to 6 of the setup with the server's URL. The REST and GraphQL endpoints are `<url>/api/v3` and `<url>/api/graphql`.
2. Check each query that the connector sends is accepted by the server's version (note the version): the search qualifiers above, the GraphQL pull request query and the review thread query. A rejected qualifier shows as a failed cycle with the server's message, never as an empty queue.
3. Behind a proxy or a private authority: `HTTPS_PROXY` and `PRDASH_CA_BUNDLE` (docs/onboarding.md, "Behind a company network") must be enough.

## 4. Push times

GitHub gives no push time for a pull request's commits. A head named by a force push carries the time of that force push; the current head, when no force push names it, carries the later of the pull request's creation and its last force push: a lower bound, never an invented exact time (`mapRevisions` in `adapters/github/pull-request.ts`).

1. On a pull request with a force push and at least one ordinary push after it, Sync now and read its revisions: `sqlite3 -readonly <data folder>/review-queue.db "select * from revision where pr_key = '<key>'"` (columns as in the migration).
2. Expect the force-pushed heads to have the time of their force push, and the current head a time no earlier than the creation and the last force push, and no later than the time of the sync that first saw it. A time later than the real push, or an earlier one than the last force push, is a difference to file.
3. On a pull request with no force push, expect one revision with the creation time as its lower bound.

## 5. A review thread of more than 100 comments

1. On a pull request with a thread of more than 100 comments (an existing one, or a person adds them in a repository made for the purpose), Sync now.
2. Expect every comment, in order (the thread is read 100 a page, up to 5,000), and no `github.thread.truncated` warning. With more than 5,000, expect the warning and the thread marked as shown in part.
3. Compare the comment count the browser shows with the count in the cache.

## 6. The commits read for provenance (F04, T019)

The connector reads `GET /pulls/{n}/commits?per_page=100` once for a PR, only when the head commit changed since it last looked and only while the allowance is above its reserve (10% of the window; `readTrailers` in `adapters/github/requirements.ts`). It uses the lines found as the PR's trailers (`commits.trailers`, which the criteria `agent.claude-trailer` and its siblings read). What the mock cannot say is whether this stays inside the reserve at the pilot's PR volume.

1. Count the open PRs the pilot's sources hold (`select count(*) from pull_request where state = 'open'`) and how many of them change head between two syncs (a number to estimate from a week of the repository's history, not guessed).
2. Read the allowance (`gh api rate_limit --jq '.resources.core'`), Sync now twice with no head moving, and again after pushing a commit to one PR. Expect the first sync to read the commits of every open PR once (one request each), the second to read none, and the third to read one.
3. Add that first-sync cost to the cost of the cycle without the commits read (the setup and first sync): record the total against the window's limit. The reserve holds when the total leaves more than 10% of the window; on a test account with a small window (60 requests an hour unauthenticated, 5,000 authenticated) say which one.
4. Expect `author.agentRule` to name the trailer rule on a PR whose commit message ends with a `Co-Authored-By: Claude` trailer (a trailer line, not a mention in the body), and `commits.trailers` to read `unknown` on a PR whose commits were not read (the reserve, a token that cannot see the commits, or more than 100 commits with no trailer in the first 100).

Record: the commits requests in a cycle, the open PR count, the allowance before and after, and whether any PR read `unknown` for a reason other than the three above.

## What to record

| Part | Run? | Requests (allowance delta) | Cycle duration | PRs / events | Differs from the mock? |
| --- | --- | --- | --- | --- | --- |
| Setup and first sync (github.com) | | | | | |
| 1 Teams | | | | | |
| 2 SAML SSO | | | | | |
| 3 Enterprise Server (version) | | | | | |
| 4 Push times | | | | | |
| 5 Long thread | | | | | |
| 6 Commits read for provenance (F04) | | | | | |

File each difference from the mock as a `type:bug` issue under #2 (title says what differs; the body has the steps and the counts, no payloads) and link it from the table.

## Record: 2026-12-17, github.com, one repository

Run with the app's own service and worker, a command-line login (`gh`) as the credential, a temporary data folder (deleted after; no token-shaped text in any of its 8 files before it went), reads only. The service ran first on its own; the source was added, every node but one repository was excluded, and the list read back from the service showed exactly one included repository (of 24 nodes: 4 owners and 20 repositories) before the worker was started and before the first Sync now. Adding the source lists names and access levels of everything the account can see, before any exclusion can be set (as the rules above say); only counts are recorded here. All 5 cached PRs afterwards belonged to the one included repository.

| Part | Run? | Requests (allowance delta: core / graphql points / search) | Cycle duration | PRs / events | Differs from the mock? |
| --- | --- | --- | --- | --- | --- |
| Setup and first sync | yes | 9 / 4 / 5 (the add's own discovery was not measured) | 4.3 s | 0 / 0 | **Yes**: every PR detail read was refused by github.com (#612, fixed in #616); the cycle still finished `ok` (#615) |
| Steady poll (second Sync now) | yes | 6 / 1 / 5 | 3.9 s | 0 / 0 | Same cause as above |
| Sync after the fix (4th cycle) | yes | 8 / 2 / 5 | 5.6 s | 5 / 5 | None seen |
| 1 Teams | not run | | | | The account is in no team |
| 2 SAML SSO | not run | | | | The account has no SSO-enforced organisation |
| 3 Enterprise Server | not run | | | | No server and no approved account |
| 4 Push times | partly | | | | 5 of 5 revisions carry the PR's creation time (one head each, no force push in the repository). 3 are earlier than the head commit's own time and 2 are later (the branch was pushed before the PR was opened), so for those two the stored time is not a lower bound of the push. This is what the documented rule gives (the later of creation and the last force push); not filed, but the wording "lower bound" should say "not earlier than the PR's creation" |
| 5 Long thread | not run | | | | The repository has no review thread in its open PRs (0 threads, 0 comments cached) |

The request deltas are the whole account's allowance, read with `gh api rate_limit` before and after, so another tool using the account at the same time adds to them; the GraphQL figure is points, not requests. Found and filed: #612 (the detail query refused), #615 (a cycle where every PR read is refused finishes `ok`).


## Azure DevOps (not run: no account has been approved yet)

The written steps, the PAT scopes, the test data and the table are in [ado-live-check.md](ado-live-check.md).
