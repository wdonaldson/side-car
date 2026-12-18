# Live check of the Azure DevOps connector (T054, #578)

Tests never call a live platform (ADR-0022), so what the mock cannot prove is checked by hand, once, with a read-only credential, and written down. This is not run in CI, and **it is not run until the owner approves a run**: this file is the plan and the table to fill. It has the same form as [the GitHub check](github-live-check.md), which found that github.com refused a query the mock accepted (#612); Azure DevOps has the same risk, since the mock does not enforce the service's schema, its scopes or its throttling.

What only a real organisation can show: a personal access token (PAT) read from a file, the identity behind it, the projects and repositories it can see, the PR list and detail, threads, votes and required reviewers, policy evaluations, drafts, completed and abandoned PRs, a comment on a PR that did not otherwise move, and the rate-limit headers.

## Rules for every part

- Reads only. The client sends `GET` and nothing else (`adapters/ado/client.ts` fixes `method: 'GET'`), and the connector implements no write action. Confirm that again before a run: `grep -rn "method:" server/src/sections/connectors/adapters/ado/` must show only `GET`. The PAT is issued with read scopes only (below), so a write would be refused by the service as well.
- The credential is a reference, never a value: a `file` credential (the path of a file that holds the PAT) or `cli-login az`. The token is not typed, printed, copied into a note or stored by this check. No log line, reply or file of the data folder may contain it (the secrets rule, ADR-0005): before deleting the folder, `grep -rlaE` it for the token's shape and for `Basic ` followed by base64, and record only the count of files that match (expect 0).
- A temporary data folder: `PRDASH_HOME=$(mktemp -d) npm start`, outside the repository. Delete it at the end and say so in the record.
- Start the service alone first (no worker), add the source, exclude everything but the test project's repositories, read `GET /api/v1/sources` back and confirm exactly the intended nodes are included, and only then start the worker and the first Sync now. Never poll before that.
- A test organisation holds nothing but the test data below. If the organisation also holds anything else, the source is limited to the test project as above and no request about any other project may appear (a `GET /api/v1/sources` list and the `ado.request` lines at debug level, counted by project, show it); stop at the first request about another project.
- Record only counts, totals, timings and differences from the mock, in the table at the end. No names of people, projects, repositories or organisations, no titles, no recorded payloads, no PAT, no organisation URL, and no local path of the token file.
- A step the organisation cannot show is marked "not run" with the reason, not skipped silently.
- Do not provoke throttling. The rate-limit part reads the headers on ordinary calls; it does not try to exhaust the allowance.

## The PAT and its scopes

One PAT for the whole run, with the smallest scopes that cover the parts, all read-only, the shortest expiry the owner is happy with, and the test organisation as its only organisation. Which call needs which scope (the scope names are the PAT form's labels; the second column is what the service documents, to be **confirmed in the run**: a call that works with less, or fails with what is listed, is a difference to record):

| Scope (PAT form) | Needed by | Without it |
| --- | --- | --- |
| Code: Read (`vso.code`) | repositories, the PR list and detail (`/git/repositories/{repo}/pullrequests`, `/pullRequests/{id}`), threads, iterations and their changes, PR statuses, file reads for ownership (`/items`), policy configurations and evaluations | the source adds but every project shows no access; a PR read is `no-access` |
| Project and Team: Read (`vso.project`) | the project list (`/projects`), teams and team membership (`/projects/{id}/teams`, `$mine=true`) | no projects found; the team reason is absent and `ado.teams.denied` is logged, the sync still finishes `synced` |
| Identity: Read (`vso.identity`) | resolving reviewer identities (`/identities`), the account behind the PAT (`/connectionData`) | reviewers shown by id, not by name; required reviewers that are groups are not expanded |
| Graph: Read (`vso.graph`) | the user's descriptor and group memberships (`/graph/...`, Azure DevOps Services only) | group-based required reviewers and "your group is asked" are absent, and `ado.groups.denied` is logged (the app tells the user: "Give the token the Graph (read) scope so teams and groups can be read, then sync again") |
| Work Items: Read (`vso.work`) | the work items linked to a PR (`/wit/workitems`) | the PR shows no linked work items; the connector treats the read as optional |

`connectionData` and the `Code` list reads are the first calls of a source; the table's minimum for "setup and a PR list" is Code, Project and Team, and Identity. Run first with **only** Code: Read, Project and Team: Read and Identity: Read; add Graph: Read and Work Items: Read for the parts that name them, and record what each addition changed. (The older note in the GitHub file names only Code and Identity; the project list and teams need Project and Team too, which this run settles.)

## Test data

A test organisation with one project and three repositories is enough. All PRs are made by a person in the browser before the run (the check itself never writes). Three accounts: the owner of the PAT (**A**, the account the check reads as), a second person (**B**), and a group of which A is a member (**G**), plus a team of which A is a member.

| PR | State | What it needs |
| --- | --- | --- |
| P1 | active, written by B | A is a required reviewer (by branch policy), no vote yet; a build policy that has run (one passing, one failing check, so two evaluations) |
| P2 | active, written by B | G is a required reviewer (a group, A a member); A has voted "Approve with suggestions" |
| P3 | active, written by A | B approved, a second reviewer voted "Wait for author"; comment threads: one active, one resolved, one on a file line, one with replies by three people, one system thread |
| P4 | active **draft**, written by B | A added as an optional reviewer |
| P5 | completed (merged), closed after the check starts | for the closing and the "no more reads" check; written by B, A reviewed |
| P6 | abandoned, written by A | closed before the check starts |
| P7 | active, written by B, no reviewer from A's side | the control: A has no part in it; with a policy of "minimum reviewers" and an unrelated team as reviewer (no `team-review-requested` for A) |
| P8 | active, written by B, A not a reviewer, a team A belongs to is a reviewer | the team reason |
| P9 | active, written by B | a PR to which a comment is added by B during the run, with no push, vote or label change (the late-comment check) |
| P10 | active, written by B, force-pushed twice | iterations: three, to read the push times |

Azure DevOps has no CODEOWNERS file: ownership here is the "required reviewers" branch policy, by path, so P1 and P2 must change files that the policy's path filter matches (and P7 files it does not). P1 to P6 and P9, P10 go in one repository; P7 and P8 in another, so the project covers more than one repository, and the third repository holds no PR (an empty repository is part of the check).

## Setup (Azure DevOps Services)

1. Start the app with a temporary data folder as above. The launch token is in `<data folder>/run/token`; send it as the cookie `prdash_token_<port>` (the port the app listens on).
2. Add the credential, by reference only: `POST /api/v1/credentials` with `{ "name": "live check", "scopeRef": "<source id>", "purpose": "api", "kind": "file", "locator": "<path of the token file>" }`. The source id for an organisation is `ado:dev.azure.com/<organisation>` (the reply of the add below says it). The path is typed into the request; its content never is. (Alternative: `kind: "cli-login"`, `locator: "az"`; the token then comes from `az account get-access-token` and is short-lived.)
3. Add the source: `POST /api/v1/sources` with `{ "platform": "ado", "edition": "ado-services", "url": "https://dev.azure.com/<organisation>" }`. Expect `identity` in the reply (the account the PAT belongs to) and a node for the project and each repository.
4. Exclude every node but the test project's, as in the rules, and read `GET /api/v1/sources` back.
5. The Azure DevOps allowance is usage-based and is not readable on its own; the app reads it from the headers of its own calls (part 11). Record the request total of a step from the `ado.request` debug lines of the worker (a count of lines, no paths) with the log level set to debug in the temporary data folder only.
6. `POST /api/v1/sync/now`, then `GET /api/v1/sync/status` until `state` is `synced`. The cycle's duration and `api_calls` are in the data folder: `sqlite3 -readonly <data folder>/review-queue.db "select started_at, finished_at, state, prs_changed, events, api_calls from sync_cycle order by started_at"`.

## 1. A PAT read from a file (`vso.code` and the rest)

1. With the file credential, Sync now. Expect `synced` and no log line, status or file of the data folder with the token.
2. Remove one scope from the PAT (a person does this in the browser), Sync now again, and read the reply: each missing scope should show in the source's access or the sync's reason in words (the table above), never `synced` with data silently missing and never the token.
3. Revoke the PAT: expect `failed` with "credential rejected" and the source waiting for a credential, not a retry loop. The hosted service answers a bad PAT with a 203 and its sign-in page, not a 401; the client treats both as rejected. Note which one the service gave.

Expected from the mock: the same results (`connectors/test/ado.test.ts`), though the mock answers 401 and never 203.

## 2. Identity

1. Read the identity the add returned and compare it with the account in the browser (a person looks; the record says only "matches" or "differs").
2. Expect the user id from `connectionData` to be the one the PR reads use as "me": P3 (written by A) reads as "yours", P2 and P1 as review requested.
3. With Graph: Read, the descriptor and A's group memberships resolve: P2 appears with the reason that a group A belongs to was asked. Without it, P2 is absent with `ado.groups.denied` logged.

## 3. Projects and repositories

1. Expect the project and its three repositories as nodes, access `ok`, in the order the service gives.
2. A repository the PAT cannot see (a second project the PAT's organisation list shows but Code: Read is not granted for, if there is one) is a node with access marked, not an error of the whole source.
3. Rename a repository in the browser and Sync now: expect the PR key to keep working (the connector uses the ids the PR reported).

## 4. The PR list and detail

1. Sync now. Expect the active PRs P1 to P4 and P7 to P10 in the cache, P6 and P5 not in the queue, and for each the title, branches, reviewers with votes, labels and the merge status.
2. Compare the counts: the PRs the browser lists as active in the project against `select count(*) from pull_request where state = 'open'`.
3. Paging beyond one page (the `$top` and `$skip` reads) needs more active PRs than the page size; the test data has ten, so mark that "not run" unless the owner adds them.
4. The first sync of the project costs at most the discovery plus 8 requests a repository plus the detail reads of the PRs (T053): record the total.

## 5. Threads

1. P3 has threads of every kind. Expect each thread with its status (active, fixed, closed, wontFix, byDesign, pending), its file and line, its replies in order and its author; the system thread (a push, a vote) not counted as a conversation (`ado.outdated.truncated` is not logged).
2. Resolve a thread in the browser and Sync now: expect the thread resolved within the next poll or the 15-minute window (part 10).
3. A thread on a line of a file that a later push moved: expect it marked outdated.

## 6. Votes and required reviewers

1. P2, P3: expect each vote's value as the service gives it (10 approved, 5 approved with suggestions, 0 none, -5 wait for the author, -10 rejected) mapped to the neutral values, and who voted.
2. The vote time: Azure DevOps keeps none on the reviewer; it is read from the system thread the vote leaves. Expect it equal to the thread's time when the thread names that vote, and to the PR's creation (a documented lower bound) when not. Record how many of the votes carried a time.
3. P1, P2: the required reviewers from the branch policy. Expect `required` on A (P1) and on G (P2), a group shown as a group, expanded to its members with Identity: Read and Graph: Read, and the same reviewers when the policy applies by path.
4. A reviewer who declined (`hasDeclined`): expect it recorded as declined, not as a vote.

## 7. Policy evaluations

1. P1 has two evaluations (one passing, one failing). Expect both in the PR's checks with their state, and the required-ness the policy gives.
2. Expect the evaluations endpoint to need its preview version (`api-version=7.1-preview`); a service that rejects it shows as a failed read of the policies of that PR, not of the whole cycle (the connector reads policies as optional). Note the version the service answered with.
3. P7: a PR with no policy has no evaluations and shows no checks, not an error.

## 8. Drafts

1. P4 is a draft. Expect it in the cache with `draft` true, and in the queue only where drafts are shown (the drafts setting is off by default: confirm it stays out of the queue and appears when the setting is turned on).
2. Mark P4 ready in the browser and Sync now: expect `draft` false at the next poll, with the fingerprint change that reads its threads again.

## 9. Completed and abandoned PRs

1. P6 (abandoned before the run): expect it neither in the queue nor in the cache, and no request about it after the first list (closed PRs are not polled, F02 T025).
2. P5: Complete it in the browser while the check runs, Sync now. Expect the closing seen at the next poll: the PR moves to `closed` with the final state `completed`, one `closed_pr` row, and no request about it afterwards; the connector reads the change through the closed-since search (`searchCriteria.status=completed` with `minTime` and `queryTimeRangeType=closed`), so record whether the service honoured `minTime` (a PR closed earlier than the time asked for must not appear).
3. Abandon another active PR the same way: final state `abandoned`.
4. Reactivate P6: expect it back in the queue at the next poll or the one after, `closed_pr` row removed, with the system comment Azure DevOps writes on reactivation.

## 10. A late comment

1. Sync now twice, five minutes apart, with nothing changed. Expect the second to cost roughly the lists and searches of the repository, not a thread read for each PR (T053; the bound is 8 requests a repository plus the PRs whose turn it is).
2. B adds one comment to P9 and nothing else (no push, vote, label or title change). Expect it in the cache within 15 minutes plus one poll interval (20 minutes at the default) and the PR as owed to the user if the comment mentions A. Record the delay measured, not the comment.
3. A push, a vote, a label or a title change on P9 at the next poll.

## 11. Rate-limit headers

1. Read what the app stored from the headers of its own calls: `sqlite3 -readonly <data folder>/review-queue.db "select * from rate_budget"` (limit, remaining, used, reset). The connector reads `x-ratelimit-limit`, `x-ratelimit-remaining`, `x-ratelimit-reset` and `retry-after`; with none of them present it assumes 200 requests per five minutes.
2. Record which of the four headers the service sent on ordinary calls (the service sends them only when usage is approaching a limit, so none is a likely and acceptable answer), and, if `x-ratelimit-delay` or `x-ratelimit-resource` appear, that they are ignored without harm.
3. The reserve (default 5% of the window): the cycle's request total against the assumed window is the figure to compare with a real window if one is reported. Throttling is not provoked.

## 12. The commits read for provenance (F04, T019)

The connector reads `GET .../pullRequests/{id}/commits?$top=100` once for a PR, only when the head commit changed since it last looked (`readTrailers` in `adapters/ado/pull-request.ts`), and uses the lines found as the PR's trailers (`commits.trailers`). The list endpoint may cut a long commit comment and mark it `commentTruncated`; a trailer sits at the end of a message, so a cut message has lost it. The connector then reads `unknown` for the PR unless the whole commits carry a trailer. What the mock cannot say is whether the real service returns the comment whole at the lengths people write.

1. Make a PR on the test data whose commits have messages of different lengths, each ending with a `Co-Authored-By: Claude` trailer: one line, a 20-line body, and a message of more than 4,000 characters.
2. Sync now and read the PR's trailers from the app (the PR view's provenance, or `GET /api/v1/queue` for the row and its author type). Expect the trailer found on the first two. For the long message, record whether the service sent `commentTruncated: true` (it is in the response; read it with a read-only `GET` in the browser or `az devops invoke`) and where it cut.
3. Record the answer to the question: do commit comments arrive whole in the commits list? If the long message is cut, the PR must show `unknown` (never "human"); a PR whose trailer sits in a cut message and is not found elsewhere must not read as a person's.
4. Confirm the read happens once per head: Sync now twice with no push and count the commits requests (the first reads, the second does not).

Record: the longest comment that arrived whole, whether `commentTruncated` ever appeared, and the commits requests in a cycle.

## 13. Azure DevOps Server (not part of the first run)

Needs a server, a collection URL, an account on it and a PAT with the same read-only scopes (`ado-server`, API version 7.0, no Graph API). Steps 2 to 6 of the setup with the collection URL; part 2 without groups; check that every query is accepted by the server's version and note the version. Behind a proxy or a private authority: `HTTPS_PROXY` and `PRDASH_CA_BUNDLE` (docs/onboarding.md, "Behind a company network") must be enough. This stays "not run" until a server and an approved account exist.

## What to record

| Part | Run? | PAT scope used | Requests | Cycle duration | PRs / events | Differs from the mock? |
| --- | --- | --- | --- | --- | --- | --- |
| Setup and first sync | yes | one token, scopes not varied | 5, then 6 | 5.2 s on the first run; not timed on the second | 5 PRs, 5 events | yes: #650 (fixed), #652 (fixed) |
| 1 PAT from a file, scope removal, revocation | file only | as above | | | | no; the token was in none of the 10 files of the data folder and the log. Scope removal and revocation not run: they need the owner to edit the token |
| 2 Identity | yes | as above | | | | yes: the groups were not read at all (#650, fixed: 13 of 13 groups read), and a group reached through a team shows no members (#670) |
| 3 Projects and repositories | yes | as above | | | 2 projects, 2 repositories | no. Rename not run |
| 4 PR list and detail | yes | as above | | | 5 of 5 active PRs; the completed one stayed out | yes: no line counts, shown as +0 -0 (#651) |
| 5 Threads | in part | as above | | | 2 open threads on one PR, as made | no. Replies by several people, outdated and resolved threads not run |
| 6 Votes and required reviewers | in part | as above | | | 1 PR with the user as required reviewer, listed as waiting on them | no. Votes and group reviewers not run: one account only |
| 7 Policy evaluations | in part | as above | | | one passing and one failing status, both right | no. Build policies not run |
| 8 Drafts | yes | as above | | | 1 draft, hidden by default and counted as hidden | no. Marking it ready not run |
| 9 Completed and abandoned | in part | as above | | | 1 completed PR, kept out of the queue | no. Closing during the run not run |
| 10 A late comment | no | | | | | not run: needs a second person |
| 11 Rate-limit headers | no | | | | | not run |
| 12 Commits read for provenance (F04) | no | | | | | not run: the item is written; the answer is for the coordinator's run (T019) |
| 13 Azure DevOps Server | no | | | | | not run: no server |

Filled on 2026-12-17 from two runs on a test organisation with six made-up PRs and one account: the first found #650, #651 and #652, and the second was on main after the fixes for #650 and #652. The parts marked as not run are still open (T058).

File each difference from the mock as a `type:bug` issue under #2 (title says what differs; the body has the steps and the counts, no payloads), link it from the table, and add what the mock should have said to the mock's own issue.
