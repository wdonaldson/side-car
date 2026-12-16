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

## Open

| # | Decision | Recommendation | Alternative | Blocks |
|---|---|---|---|---|
| 1 | **Accept ADR-0001 and the F00 ADR set (0007–0020)** | Accept 0001 now; accept 0007–0013 and 0019–0020 with it; accept 0014–0018 after decisions 2, 3, 8 and 10 | Accept piecemeal as M1 needs each | Scaffold #18 and all of M0 (AC-F00-3.1, 3.2) |
| 2 | **Constitution VII amendment (MINOR)**: urgency criteria and auto-review rules become data kinds of the criteria engine; **fact providers** and **criteria operators** join the code extension points; a code `SystemAlertSource` stays for non-PR urgency | Amend; the nine named extension points stay, so AC-F00-2.1 still holds | Keep both as code contracts and run F17 beside them (two ways to define the same rule) | #103, #104, AC-F00-2.1, 2.5; F17 M1 |
| 3 | **Constitution X wording: proof per AC.** Today it reads "a Playwright test for every AC" | Amend (PATCH): "a tagged proof per AC: Playwright by default; `unit`, `integration` or `check` when declared in `ac-proof.json`"; `connectors` and `workspace` have integration suites | Playwright for every AC, adding fake screens for back-end ACs | `check:ac` design (AC-F00-8.3), section suites (AC-F00-8.1) |
| 4 | **Milestone inversions.** M1 features need: p75 (F14, M5), platform writes (F05, M2), the content check (F08, M4), and range-diff (F09, M3, used by F06 at M2) | Pull the cores forward: `metrics` p75 and `directory` into M1; the `actions` core into M1; the content check into `facts` at M1; F06 at M2 compares file content via the API and adopts range-diff when `workspace` lands | Move the dependent ACs (AC-F02-3.2, AC-F03-3.2, 4.2, 6.4, AC-F04-2.2, F02 fast-path view) to later milestones | ROADMAP and M1 sub-issues; SC-F00-3 |
| 5 | **Away mode routes new requests to a backup (AC-F03-6.6)**: an automatic reviewer change, against principle IV and ADR-0004 | Make it a prompted one-click action per request ("Route to Sam?"), or local-only (hide and count nothing against you); edit the AC on F03 | Amend IV to allow a standing, user-configured rule (weakens "no setting can turn automatic posting on") | F03 spec; ADR-0012 |
| 6 | **Who owns teams and cross-platform identity** (who is "me" per source, the same person on GitHub and ADO, team ↔ repos, review load) | A `directory` section with ACs added to F01 (identity) and F02 (teams): app-defined teams seeded from platform teams and groups | A new epic, or platform teams only (no cross-platform teams) | F02, F03, F04, F08, F14; `directory` section |
| 7 | **Service-account tokens (ADR-0006) vs "posted as me"**: under a service-account PAT, "requested from me" and "posted as my comment" resolve to the service account | Store the human's account per source apart from the credential's identity (`platform_account`); refuse posting with a non-personal credential, or label it clearly in the confirmation | Allow it and show the service account as the author | F12 M1, connector contract (`getIdentity`), F03 "me" |
| 8 | **Unattended reviews on a subscription or an API key** | Allow on a subscription with a run-count cap that leaves headroom, a clear "shares your plan" warning and pause on plan limits; require an API key for more than N runs a day. Check the firm's policy on automated use of subscription seats | Require an API key for any unattended run (simpler, and `--bare` hardening applies) | F09 M3 first-run setup, ADR-0015, ADR-0016 profile |
| 9 | **Activity log home epic** (constitution XI requires it; no epic has testable ACs) | A "Transparency" user story in F13 (Activity view, diagnostics bundle), with AC-F00-8.5 as the architecture AC | Its own small epic | `activity` section ACs; SC "every post shows its click" |
| 10 | **Caps: a repo can lower, not raise, a Global cap** (amends ADR-0006) | Accept: cap keys combine by minimum along the scope path; overrides show the cost delta; a hard ceiling only in the config file | Keep caps Global-only (ADR-0006 today): no per-project tightening | F09/F11 limits, ADR-0015 |
| 11 | **Minimum supported width** | Full three-column layout from 1280 px; 1024–1279 px with the action column in a drawer; below 1024 read-only single column (as F18 proposes) | 1024 px as the full layout | F18 M2, AC-F18-3.2, layout tokens |
| 12 | **PM2 distribution and licence**: pinned local dependency (AGPL-3.0, unmodified) behind the `prdash` launcher; Windows best effort | Accept, with a licence check by whoever owns legal review | Global PM2 install; or drop PM2 for end users and keep it for developers and the pilot | ADR-0020, AC-F00-9.1 |
| 13 | **AI states**: add "stale" (head moved after a review) and keep "queued (runs at hh:mm)" distinct from "skipped" (AC-F09-3.4 says "shown as skipped") | Add "stale"; show deferred runs as "skipped for now: reason · runs at hh:mm" so AC-F09-3.4 holds | Leave the state list as is | Principle II wording (PATCH), F09 |
| 14 | **Criteria cascade depth**: may a lower scope replace a criterion's `when` entirely, or only change `enabled` and `params`? | Params and enabled at every scope; full `when` replacement only at Global and source, in the Advanced editor | Full replacement at every scope | F17 M2 editor, ADR-0014 |
| 15 | **Start at login default** | Off by default; offered in first-run setup with a one-line explanation | On by default | ADR-0009; F13 |
| 16 | **Auto-review on battery** | Paused on battery by default; running jobs finish unless below 15%; a setting to allow | Run on battery | ADR-0009; F09 limits |
| 17 | **OS notifications for background results** | Opt-in only; the only default desktop alert is a tripped cost breaker | On for raised PRs | ADR-0009, F15, principle VIII |
| 18 | **Approve gate and failing required checks**: constitution I says "every file viewed"; AC-F05-2.2 also requires green required checks | Required checks block Approve only where the platform would block merge; otherwise warn | Always block | F05, F06; `review` approval policy |
| 19 | **Per-person load**: naming "lowest load on Billing: Sam, 2 open" (AC-F03-6.4, 6.5) vs VIII "load at team level only" | Allow a suggestion inside a reviewer picker (not a ranking), never a leaderboard | Team level only; no named suggestion | F03, F08, F14 |
| 20 | **F14 history**: Team health needs merged and closed PRs (12 weeks); F01 syncs open PRs only | Backfill closed-PR metadata on first sync within the rate budget; drop "review depth per 100 lines" for teams | Keep F14 to open PRs | F01, F14 |
| 21 | **Network destinations**: later channels (email, Teams, Slack) add hosts beyond the platforms and the engine (ADR-0002) | Desktop and in-app only in phase 1; each later channel declares destinations behind a Global opt-in | Amend ADR-0002 now | F15 |
| 22 | **Cost defaults** ($5/day, $1/run, 20 runs/day, 6/hour, 3/PR/day, 25 turns, 10 min, concurrency 1) | Keep as placeholders until the F09 measurement spike (20 fixture PRs per model) | Fix them now | F09 |
| 23 | **"Run once anyway" past a cap** | Allow, with the estimate shown, still under the hard ceiling | No override | F09 |
| 24 | **Diagnostics bundle names** | Pseudonymize org, repo and user names by default | Real names by default | ADR-0017 |
| 25 | **Fails-on-base check** | Blocking for `type:bug`, advisory for features | Blocking for all | ADR-0018 |
| 26 | **Recording sandbox orgs and credentials** | Owned by the owner, on a maintainer machine | A shared CI secret | Fixture recordings, connector contract suite |
| 27 | **Epic housekeeping**: `spec.md` lacks AC-F00-2.5 (the epic has it); AC-F00-1.2 and #102 say "F01–F15" but F16–F18 exist | Re-pull #101 before `/speckit-tasks`; edit AC-F00-1.2 to "F01–F18" (or "every feature epic") | Leave as is (the traceability table already covers F01–F18) | `/speckit-tasks` for F00 |
| 28 | **Launch token after a PM2 restart** | New token per launch; open tabs show "run `prdash open`" | Keep a token per `prdash start` session across restarts | ADR-0020, constitution V wording |

## Top five, in one line each

1. Accept ADR-0001 (and the F00 set) so the scaffold can start.
2. Amend VII: criteria kinds as data, fact providers and operators as code.
3. Amend X: a tagged proof per AC, Playwright by default.
4. Fix the milestone inversions by pulling `actions`, p75, `directory` and the content check into M1.
5. Resolve away-mode routing against principle IV.
