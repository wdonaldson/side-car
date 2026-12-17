# Owner decisions for F00

Questions only the owner can answer, ranked by what they block and how soon. Each has a recommendation, the main alternative, and what waits on it. Scope changes go on the epic (`needs-decision`), not in this file (constitution III). Numbers are referenced from the plan and ADRs; don't renumber.

## Decided (2026-12-16)

| # | Decision | Recorded in |
|---|---|---|
| 11 | Fluid and responsive from 360 px phones to wide monitors, with full review on a phone | Constitution XII, F18 (#123), #127 |
| 26 | No sandbox orgs: stateful mock GitHub and Azure DevOps servers, plus a mock review engine | ADR-0022, #144, #146 |
| 27 | Epic housekeeping (AC-F00-2.5 in `spec.md`; AC-F00-1.2 and #102 cover all epics) | Done |
| — | Support every edition (GitHub.com, Enterprise Cloud and Server; Azure DevOps Services and Server); ADO PATs; GitHub SSH keys for git, a token for the API; proxies and custom CAs | #145 |
| — | Industry benchmarks plus a locally generated baseline | #147, `docs/research/review-benchmarks.md` |
| — | Component library in Storybook is a base requirement | ADR-0022, #148 |
| — | No telemetry | ADR-0021, constitution Constraints, #150 |
| — | Time zone detected, set at Global, overridable per source, project or repo | #152 |
| — | Trial the spec-kit loop after the open decisions and planning | #149 |
| 1 | ADR-0001 and ADRs 0007–0020 accepted | ADR index, #141 |
| 2 | Constitution VII: criteria as data; fact providers and criteria operators are extension points | Constitution 1.5.0 |
| 3 | Constitution X: a tagged proof per AC, Playwright by default, declared in `ac-proof.json` otherwise | Constitution 1.5.0, AGENTS.md |
| 4 | Pull forward to M1: team p75 (#76), the write-path core (#54), the content check (#153), directory (#154, #155); F06 compares file content via the API until range-diff lands | #142, ROADMAP |
| 6 | Identity in F01 (US6) and app teams in F02 (US6): the `directory` section | #143, #154, #155 |
| 9 | Activity log in F13 (US4, Transparency) | #143, #156 |
| 12 | PM2 used unmodified (AGPL-3.0) behind the launcher; licence policy with `check:licences` and an SBOM | `docs/practices/dependencies-and-licences.md`, #151 |
| 8 | Default engine is `claude -p` on the user's own login (most users have no API key). Unattended reviews run on it with a daily run cap, a "shares your plan" warning and a pause on usage limits; past the cap they wait. An API key is optional, never required | ADR-0015, ADR-0016, F09 |
| 10 | Caps combine by minimum: a lower scope can tighten, never raise; hard ceiling only in the config file | ADR-0015 (amends ADR-0006) |
| 5 | Away mode holds new requests locally (nothing posted, nothing counts against you) and offers a one-click "Route to <backup>?" per request | F03 (AC-F03-6.6), ADR-0012 |
| 7 | The user's own account is recorded per source apart from the sync credential; service-account or shared credentials can read, never post; confirmations name the posting account | F12 (US6), ADR-0012, ADR-0006 |
| — | Sample code for the mocks lives in `wdonaldson/pr-reviewer-samplerepo` | ADR-0022, #144 |

## Decided (2026-12-17, architecture review)

| Decision | Recorded in |
|---|---|
| D4: real PRs in the installed app's queue come first, with facts not built yet shown as unknown; F17 and F03 pause after a close-out | #324, #306, the "Paused" sections of `specs/017-*/tasks.md` and `specs/003-focus/tasks.md` |
| D5: a read-only live check against this repository on github.com; Azure DevOps when the owner names an organisation | #578 |
| D6: an early trial of `claude -p` review on 20 merged PRs | #583 |
| D7: the responsive layout stays; full review on a phone waits for a secure way to connect one (amends 11) | Constitution 1.7.0 (XII), #123 |
| D8: no version bumps on internal code contracts before v0.1 | ADR-0013, #101 |
| D9: Chromium only until the cross-browser pass | Constitution 1.7.0 (XII), #442 |
| The project board tracks the core build; smaller items are repository issues. Paused work is closed out | Constitution 1.7.0 (III) |

## Open

| # | Decision | Recommendation | Alternative | Blocks |
|---|---|---|---|---|
| 13 | **AI states**: add "stale" (head moved after a review) and keep "queued (runs at hh:mm)" distinct from "skipped" (AC-F09-3.4 says "shown as skipped") | Add "stale"; show deferred runs as "skipped for now: reason · runs at hh:mm" so AC-F09-3.4 holds | Leave the state list as is | Principle II wording (PATCH), F09 |
| 14 | **Criteria cascade depth**: may a lower scope replace a criterion's `when` entirely, or only change `enabled` and `params`? | Params and enabled at every scope; full `when` replacement only at Global and source, in the Advanced editor | Full replacement at every scope | F17 M2 editor, ADR-0014 |
| 15 | **Start at login default** | Off by default; offered in first-run setup with a one-line explanation | On by default | ADR-0009; F13 |
| 16 | **Auto-review on battery** | Superseded (#652): the kind of power or network the machine is on holds no job and there is no setting. Pause all, active hours, the cost caps and the rate-limit reserve are the limits | Pause on battery by default | ADR-0009; F09 limits |
| 17 | **OS notifications for background results** | Opt-in only; the only default desktop alert is a tripped cost breaker | On for raised PRs | ADR-0009, F15, principle VIII |
| 18 | **Approve gate and failing required checks**: constitution I says "every file viewed"; AC-F05-2.2 also requires green required checks | Required checks block Approve only where the platform would block merge; otherwise warn | Always block | F05, F06; `review` approval policy |
| 19 | **Per-person load**: naming "lowest load on Billing: Sam, 2 open" (AC-F03-6.4, 6.5) vs VIII "load at team level only" | Allow a suggestion inside a reviewer picker (not a ranking), never a leaderboard | Team level only; no named suggestion | F03, F08, F14 |
| 20 | **F14 history**: Team health needs merged and closed PRs (12 weeks); F01 syncs open PRs only | Backfill closed-PR metadata on first sync within the rate budget; drop "review depth per 100 lines" for teams | Keep F14 to open PRs | F01, F14 |
| 21 | **Network destinations**: later channels (email, Teams, Slack) add hosts beyond the platforms and the engine (ADR-0002) | Desktop and in-app only in phase 1; each later channel declares destinations behind a Global opt-in | Amend ADR-0002 now | F15 |
| 22 | **Cost defaults** ($5/day, $1/run, 20 runs/day, 6/hour, 3/PR/day, 25 turns, 10 min, concurrency 1) | Keep as placeholders until the F09 measurement spike (20 fixture PRs per model) | Fix them now | F09 |
| 23 | **"Run once anyway" past a cap** | Allow, with the estimate shown, still under the hard ceiling | No override | F09 |
| 24 | **Diagnostics bundle names** | Pseudonymize org, repo and user names by default | Real names by default | ADR-0017 |
| 25 | **Fails-on-base check** | Blocking for `type:bug`, advisory for features | Blocking for all | ADR-0018 |
| 27 | **Epic housekeeping**: `spec.md` lacks AC-F00-2.5 (the epic has it); AC-F00-1.2 and #102 say "F01–F15" but F16–F18 exist | Re-pull #101 before `/speckit-tasks`; edit AC-F00-1.2 to "F01–F18" (or "every feature epic") | Leave as is (the traceability table already covers F01–F18) | `/speckit-tasks` for F00 |
| 28 | **Launch token after a PM2 restart** | New token per launch; open tabs show "run `prdash open`" | Keep a token per `prdash start` session across restarts | ADR-0020, constitution V wording |

## Top five, in one line each

1. Accept ADR-0001 (and the F00 set) so the scaffold can start.
2. Amend VII: criteria kinds as data, fact providers and operators as code.
3. Amend X: a tagged proof per AC, Playwright by default.
4. Fix the milestone inversions by pulling `actions`, p75, `directory` and the content check into M1.
5. Resolve away-mode routing against principle IV.
