# Code review benchmarks and a local baseline

> Research input, December 2026. Figures were checked against the cited pages on 2026-12-16. **[2nd]** means the figure came from secondary coverage only. **[unverified]** means it could not be confirmed. Vendor reports (LinearB, Graphite, Jellyfish, Faros, CodeRabbit) sell tools for the problem they measure.

**Headline.** The only published four-band benchmark for PR flow is LinearB's 2026 report: 8,109,244 PRs, 4,813 teams, 163,820 contributors, 42 countries, data to about September 2025. LinearB takes each organization's **p75**, ranks the organizations, and bands them. Elite is the top 10%, Good the top 30%, Fair the top 60%, and Needs focus the bottom 40%. Elite p75 pickup is under 1 h and elite p75 review is under 3 h. DORA stopped publishing clusters in 2025 and now publishes distributions. Review depth, review rounds and revert rate have **no** credible published bands, so PR Review Dash must take its guardrail baseline locally.

## 1. Summary

"Typical" is LinearB's *Fair* band. All hours are wall-clock, because LinearB does not say whether it uses business hours **[unverified]**.

| Metric | Definition | Elite / Good / Typical / Needs focus | Sources |
|---|---|---|---|
| Pickup time (p75) | Ready for review → first review activity | < 1 h / 1–4 h / 5–16 h / > 16 h (enterprise 1000+: < 2 / 2–4 / 5–13 / > 13) | LinearB 2026 |
| Review time (p75) | First review activity → merge (= approve time + merge time) | < 3 h / 3–14 h / 15–24 h / > 24 h | LinearB 2026 |
| Approve time (p75) | First comment → first approval | < 10 h / 10–22 / 23–42 / > 42 | LinearB 2026 |
| Merge time (p75) | First approval → merge | < 1 h / 1–3 / 4–16 / > 16 | LinearB 2026 |
| PR cycle time | First commit → merge | Swarmia: < 24 h / < 5 d / ≥ 5 d (3 bands; mapping inferred). LinearB's cycle time runs to *production*: < 25 / 25–72 / 73–161 / > 161 h | Swarmia docs; LinearB 2026 |
| PR size (p75) | Lines added + deleted | < 100 / 100–155 / 156–228 / > 228 | LinearB 2026; SmartBear (≤ 200–400 LOC per sitting); Graphite (aim for a median of about 50) |
| Review rounds | Reviewer feedback → author push cycles | No bands. Google 2014–16: > 80% of changes done in one round | Sadowski et al. 2018 [2nd] |
| No-comment approvals | % merged PRs approved with zero review text | No bands. 46% (Graphite, 2023 onward); about 48% of PRs with no comments (Jellyfish [unverified date]) | Graphite; Jellyfish |
| Merged without review | % merged PRs with no approving review | No bands. > 50% at ≤ 5 committers, < 10% at 50+, < 5% at 200+ | Graphite [no n or date] |
| Rework rate | % of changed lines that rewrite code < 21 days old | < 3% / 3–5% / 6–8% / > 8% | LinearB 2026 |
| Acceptance rate | % PRs merged within 30 days of ready | All PRs: > 95% / 91–95 / 85–90 / < 85. Agentic AI: > 71 / 61–71 / 42–60 / < 42 | LinearB 2026 |
| Change failure rate | % deployments causing a production failure | LinearB: < 1% / 1–4 / 5–17 / > 17. DORA 2024 clusters: elite 5%, high 20%, medium 10%, low 40%. DORA 2025: 8.5% of teams at 0–2%, 39.5% above 16% | LinearB 2026; DORA 2024 [2nd, Octopus]; DORA 2025 [2nd, RDEL] |

Treat these as comparison points, not targets. LinearB's cohort is its own customers (60% start-ups, 57% North America). Self-reported DORA data and vendor telemetry do not mix.

## 2. Metrics: definition, computation, pitfalls

**Shared conventions.** Field names were confirmed in the GitHub REST and GraphQL docs and the Azure DevOps (ADO) REST 7.1 docs. A *human reviewer* is anyone who is neither the author nor a bot or service identity. Every duration is computed twice, in wall-clock hours and in business hours (see 4.5).

### 2.1 Ready time (the anchor for most metrics)
- **GitHub:** `created_at` if the PR was never a draft. Otherwise the first `ready_for_review` event, from REST issue events or the timeline, or `READY_FOR_REVIEW_EVENT` in GraphQL `timelineItems`. If `convert_to_draft` occurs later, pause the clock until the next ready event.
- **ADO:** `creationDate` when `isDraft` is false. The 7.1 docs show no timestamp for draft → published **[unverified]**. For backfill, flag such PRs and use `creationDate`. Going forward, the app should record the flip when it syncs.
- **Pitfalls:** PRs opened as drafts by agents can sit for days and inflate pickup time. Without draft handling, agent PRs look worse than they are.

### 2.2 Pickup time
- **Definition:** ready → first human review activity. That activity is a submitted review in any state, an inline review comment, or a vote.
- **GitHub:** the earliest of `reviewed` timeline events (`submitted_at`; REST `GET /pulls/{n}/reviews`, `submitted_at`, which PENDING reviews lack), GraphQL `PULL_REQUEST_REVIEW.submittedAt`, and the first review comment by a human non-author. Exclude `user.type == "Bot"`. `review_requested` (`requested_reviewer`) gives an alternative anchor, "request → first review".
- **ADO:** threads from `GET .../pullRequests/{id}/threads`. Take the earliest `publishedDate` among (a) threads whose `properties.CodeReviewThreadType = VoteUpdate` from a non-author with a non-zero vote, and (b) comments with `commentType == "text"` by a non-author human. Skip `commentType == "system"` and service identities (`isContainer`, "Build Service").
- **Pitfalls:** An AI review bot's comment is not pickup; report it separately as `ai_first_response`. PRs still unreviewed at the end of the window are right-censored, so report how many there are and their age; do not drop them. Weekends dominate tails, so publish business hours next to wall-clock. Agent PRs show 5.3× longer pickup (LinearB), so always split by origin.

### 2.3 Review time, approve time, merge time
- **Definition:** first review → merge. Approve time runs from first review to first approval. Merge time runs from first approval to merge.
- **GitHub:** approval = first review with `state` APPROVED (GraphQL `PullRequestReviewState`: APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED, PENDING). Merge time is `merged_at`. A PR closed unmerged has `closed_at` set and `merged_at` null.
- **ADO:** approval = the first `VoteUpdate` whose `CodeReviewVoteResult` is 10 (approved) or 5 (approved with suggestions); −5 means waiting for author, −10 rejected. Merge = `closedDate` where `status == completed`. Exclude `abandoned`. `autoCompleteSetBy` marks auto-complete, which shortens merge time mechanically.
- **Pitfalls:** A DISMISSED approval after a force-push should restart approve time. Auto-merge and merge queues make merge time measure CI, not people.

### 2.4 Time to merge and PR cycle time
- **Time to merge:** ready → merge. **PR cycle:** first commit → merge. GitHub has no `created_at` on the `committed` event, so take the commit author date from GraphQL `PULL_REQUEST_COMMIT` or REST `/pulls/{n}/commits`. In ADO use `commits[].author.date` with `includeCommits=true`, or iteration commits.
- **Pitfalls:** Rebases rewrite commit dates. LinearB's cycle time includes deploy time, so compare our PR cycle with LinearB coding + pickup + review, not with its cycle band.

### 2.5 Review rounds
- **Definition:** the number of times a human reviewer asked for changes and the author then pushed. A request for changes is CHANGES_REQUESTED, an ADO vote of −5 or −10, or an unresolved text thread.
- **GitHub:** CHANGES_REQUESTED reviews, each followed by a new commit or `head_ref_force_pushed` (`HEAD_REF_FORCE_PUSHED_EVENT`).
- **ADO:** `GET .../iterations`, where `reason` ∈ {push, forcePush, rebase, create, retarget, resolveConflicts, unknown}. Count `push` and `forcePush` iterations whose `createdDate` follows a negative vote or new reviewer thread. Ignore `rebase` and `retarget`.
- **Pitfalls:** Force-pushes erase GitHub's "since last review" view. A zero-round rate near 100% together with high no-comment approvals points to rubber-stamping, not quality.

### 2.6 PR size
- **Definition:** additions + deletions, excluding lockfiles, vendored files and generated files. Report the files count too.
- **GitHub:** `additions`, `deletions`, `changed_files` (REST and GraphQL `changedFiles`). Per-file numbers come from `GET /pulls/{n}/files`, which allows path exclusions.
- **ADO:** neither `GitPullRequest` nor `GitPullRequestIteration` carries line counts. Compute `git diff --numstat` in a local clone between the merge base and `lastMergeSourceCommit`. The app already keeps worktrees. Files changed come from the iteration `changeList`.
- **Evidence:** SmartBear and Cisco found review effectiveness falls beyond 200–400 LOC and above about 500 LOC/hour. That study is pre-2023 and vendor-run. Graphite reports reviewers 4.5× more likely to request changes on large PRs. A study of 845,316 PRs found no size–merge-time relationship (arXiv 2203.05045), so size may hurt depth more than speed.

### 2.7 Review depth (the "not shallower" guardrail)
- **Metrics:** human review comments per PR (inline plus review bodies, excluding bot, author and system comments); comments per 100 changed lines; the no-comment approval rate; the merged-without-human-approval rate; and, if PR Review Dash is used, the share of files viewed before approval (app-local data only).
- **GitHub:** review `body`, `GET /pulls/{n}/comments`, issue comments from non-authors.
- **ADO:** `commentType == "text"` comments by non-authors. `threadContext.filePath` marks inline comments. Thread `status` (fixed, wontFix, closed, byDesign) gives the share of comments resolved.
- **Pitfalls:** Comment counts reward noise. Pair depth with escaped-defect proxies (2.8) and never rank individuals. At Microsoft, about a third of review comments were judged not useful (Bosu et al., 2015) **[2nd]**.

### 2.8 Rework, reverts and change failure
- **Revert rate (PR proxy):** the share of merged PRs reverted within 30 days. GitHub's revert button opens a PR titled `Revert "<title>"`, so match that title prefix plus a reference to the original PR. Revert titles generated by ADO are **[unverified]**. No industry revert benchmark was found. One 2026 preprint saw 0.3% within 30 days in its own sample.
- **Follow-up fix rate:** merged PRs that touch the same files within 14 days and are labeled or titled as fixes or hotfixes. This is heuristic, so report it as a trend only.
- **Rework rate (LinearB):** lines rewriting code under 21 days old. This needs `git blame`-level analysis, so defer it to v2.
- **CFR:** needs deployment and incident data, which PR APIs do not hold. Leave it out of the baseline and cite DORA and LinearB only as context.

## 3. AI-generated PRs: what is known

- **Volume.** Copilot coding agent opened more than 1M PRs between May and September 2025, and GitHub merged 43.2M PRs a month (+23% year on year) (Octoverse 2025). Agents started over 40% of GitHub PRs in September 2026, up from 17% in March (Octoverse 2026) **[2nd]**. At the most advanced organizations, 13–14% of PRs are agent-opened (Faros 2026).
- **Size.** p75 is 293 lines for agentic PRs, 408 for AI-assisted and 157 for unassisted; medians are 89, 96 and 26 (LinearB 2026). Faros found average PR size up 154% on high-AI teams in 2025 and up 71.8% in 2026.
- **Waiting and review.** p75 pickup is 1,055 min for agentic PRs, 496 for AI-assisted and 201 for unassisted; p75 review is 382, 194 and 252 min (LinearB). Faros 2025 found review time up 91% and PRs merged up 98%. Faros 2026 figures of +441.5% median time in review and +156.6% to first review are **[2nd]**.
- **Acceptance.** LinearB has AI PRs at 32.7% merged within 30 days against 84.4% for manual PRs. AIDev covered 456,535 agent PRs in popular repos: humans 76.8%, Codex 65.3%, Claude Code 52.5%, Cursor 51.4%, Devin 48.9%, Copilot 38.2% (Li, Zhang, Hassan, July 2025). GitHub reports 90% of *agent-involved* PRs merged within two weeks against about 86% of others **[2nd]**. The definitions differ, since agent-*involved* includes human-driven work.
- **Depth.** In AIDev, 58.2% of agent PRs and 75.3% of human PRs had no explicit review. LinearB survey respondents describe AI-PR reviews as quicker but shallower and report more rubber-stamping (qualitative).
- **Defects and stability.** CodeRabbit (vendor; 470 PRs) found about 1.7× more issues in AI-co-authored PRs. Faros reported bugs per developer +9% (2025) and incidents per PR +14.5% (2026). DORA 2024 estimated delivery stability −7.2% and throughput −1.5% as AI adoption rose, and code review speed +3.1% per 25% more AI adoption. DORA 2025, with nearly 5,000 respondents, found AI now raises throughput but is still associated with *more* instability.
- **AI reviewers.** Microsoft reports a 10–20% median improvement in PR completion time across 5,000 repos (engineering blog, July 2025; no method published). At one company using a Qodo-based reviewer, average closure time rose from 5 h 52 m to 8 h 20 m, while 73.8% of its comments were resolved (Cihan et al., ICSE SEIP 2025).
- **Implication.** A changing origin mix moves every average by itself, so the baseline must split each metric by origin and report the mix.

## 4. Baseline specification

**4.1 Tool.** A read-only local command, `npm run baseline` (`server/src/bin/baseline.ts`; the computation is in the metrics section behind a `ReviewFactsSource` port, so the synced data and the mock scenarios feed it alike), that uses the user's existing credentials through keychain references (ADR-0005). For GitHub that is a read-only token or `gh auth token`; for ADO, a PAT with `vso.code` read access. It sends only GET requests and makes no network calls beyond the configured platforms (ADR-0021). It writes local files only. It never posts, labels or comments.

**4.2 Window and population.** By default, the 90 days ending at 00:00 UTC on the run date. Count PRs whose ready time falls in the window and whose target is the default branch or a protected branch. Count PRs still open at the window's end for aging and censoring. Freeze the config and record its SHA-256 in the output, so a post-adoption run uses the same rules.

**4.3 Exclusions.** Each is counted in coverage, never silently dropped:
- Dependency bots (Dependabot, Renovate, Snyk): reported as their own origin, excluded from team medians.
- Abandoned or closed-unmerged PRs: excluded from time metrics, included in the acceptance rate.
- Mass changes over 5,000 changed lines after path exclusions, or lockfile/generated-only changes: reported separately.
- PRs whose author is the only reviewer of record: kept, and counted in merged-without-human-approval.
- PRs with API errors: listed in coverage by count and reason.

**4.4 Origin classes.** `human`, `ai_assisted`, `agent`, `dependency_bot`, `other_bot`, `unknown`. An agent PR has a bot or app author, or an author on the configured agent-login list, or a known agent branch prefix. `ai_assisted` requires a co-author trailer or a label. Detection is heuristic **[unverified completeness]**, so report the share of each class.

**4.5 Business hours.** Each team has an IANA timezone, working days (default Mon–Fri), hours (default 09:00–17:00) and a holiday list. Pickup and review use the **reviewing team's** calendar; cycle time uses the author team's. A business-hours duration is the overlap of the interval with working windows. If no calendar is configured, report wall-clock only and say so in coverage.

**4.6 Grouping and privacy.** Teams come from a user-supplied map: repo or ADO project to team. Output only team labels, metric values and counts, with no logins, names, titles, branches, paths or code. Suppress any cell with n < 10 (`"suppressed": true`). Repository identifiers are excluded, or included as salted hashes only when the user opts in.

**4.7 Metrics per team × origin.** Report p50, p75, p90 and n for: pickup_h, review_h, approve_h, merge_h, time_to_merge_h, pr_cycle_h (each in `_wall` and `_biz` forms), size_lines, files_changed, review_rounds. Report rates for: no_comment_approval, merged_without_human_approval, acceptance_30d, revert_30d. Report human_comments_per_pr and comments_per_100_lines (p50 and mean). Add open_unreviewed_over_1bd and open_unreviewed_over_3bd counts at window end.

**4.8 Output.** `baseline-<runDate>.json` and a flat `baseline-<runDate>.csv`, both in a user-chosen folder (`--out`). The JSON also carries `kind: "review-baseline"` (as the eval scorecard carries `kind`), `source`, `coverage_line` (the line in 4.9), `coverage.biz_hours_teams`, `coverage.metrics_unavailable` (what a platform could not supply, for example size on ADO), a `band` on each cell that has a published band, and an `all` origin that is every origin except dependency bots. A suppressed cell keeps only `n`. Percentiles are nearest-rank. Business hours come from the settings keys `time.businessHours`, `time.timeZone` and `time.holidays`; a team in the config may override them.

CSV columns:
`run_date, window_start, window_end, config_sha256, platform, team, origin, metric, unit, clock, n, p50, p75, p90, mean, rate, suppressed, benchmark_source, benchmark_band`

JSON shape:
```json
{
  "schema": "prdash-baseline/1",
  "run_date": "2026-12-16", "window": {"start": "2026-09-17", "end": "2026-12-16", "days": 90},
  "config_sha256": "…", "tool_version": "…",
  "coverage": {"prs_seen": 0, "prs_measured": 0, "excluded": {"dependency_bot": 0, "mass_change": 0, "abandoned": 0, "api_error": 0},
               "draft_ready_time_inferred": 0, "origin_unknown_share": 0.0, "biz_hours_configured": true, "sources_failed": []},
  "teams": [{"team": "Payments", "platform": "ado", "origin": "agent",
             "metrics": {"pickup_h_biz": {"n": 0, "p50": 0, "p75": 0, "p90": 0}, "no_comment_approval": {"n": 0, "rate": 0.0}}}],
  "benchmarks": [{"metric": "pickup_h_wall", "stat": "p75", "elite": "<1", "good": "1-4", "fair": "5-16", "needs_focus": ">16", "source": "LinearB 2026"}]
}
```

**4.9 Coverage line.** The script prints this, and the JSON carries it:
`Coverage: 1,212 of 1,290 PRs measured (94%) across 6 teams / 2 platforms; excluded 41 dependency-bot, 22 mass-change, 15 API errors; draft ready time inferred for 9 ADO PRs; origin unknown 3%; business hours: configured for 6 of 6 teams.`

**4.10 Showing that it helped.** Rerun with the same config 90 days after adoption. Success means p75 pickup and review time are lower, while no-comment approval, merged-without-human-approval and revert_30d are no worse, and the origin mix is reported. Meta paired its time-in-review goal with a skim guardrail ("Eyeball Time") for the same reason.

## 5. Sources (accessed 2026-12-16)

- LinearB, *2026 Software Engineering Benchmarks Report*, Dec 2025. https://assets.linearb.io/image/upload/v1765300694/resources/LinearB_2026_Software_Engineering_Benchmarks_Report.pdf
- DORA, *Accelerate State of DevOps 2024* (cluster table via Octopus). https://dora.dev/research/2024/dora-report/ ; https://octopus.com/blog/2024-devops-performance-clusters
- Google Cloud, announcing the 2024 DORA report (AI effect sizes). https://cloud.google.com/blog/products/devops-sre/announcing-the-2024-dora-report
- DORA, *2025 State of AI-assisted Software Development*. https://services.google.com/fh/files/misc/2025_state_of_ai_assisted_software_development.pdf ; distributions via RDEL #115: https://rdel.substack.com/p/rdel-115-what-are-the-2025-benchmarks ; RedMonk summary: https://redmonk.com/rstephens/2025/12/18/dora2025/
- DORA metrics definitions. https://dora.dev/guides/dora-metrics/
- Sadowski et al., *Modern Code Review: A Case Study at Google*, ICSE SEIP 2018 (9M changes, 2014–16). https://research.google/pubs/modern-code-review-a-case-study-at-google/ ; figures via Univ. of Waterloo course summary: https://plg.uwaterloo.ca/~migod/846/current/summaries/10-Youssef-GoogleCodeReview-slides.pdf
- Maddila et al., *Nudge*, TOSEM 2022 (Azure DevOps, 147 repos). https://arxiv.org/abs/2011.12468
- Bosu, Greiler, Bird, *Characteristics of Useful Code Reviews*, MSR 2015. https://www.microsoft.com/en-us/research/?p=168510
- Microsoft Engineering, AI-powered code reviews, Jul 2025. https://devblogs.microsoft.com/engineering-at-microsoft/enhancing-code-quality-at-scale-with-ai-powered-code-reviews/
- Cihan et al., *Automated Code Review in Practice*, ICSE SEIP 2025. https://arxiv.org/abs/2412.18531
- SmartBear, peer code review best practices (Cisco study). https://smartbear.com/learn/code-review/best-practices-for-peer-code-review/
- GitHub, Octoverse 2025. https://github.blog/news-insights/octoverse/octoverse-a-new-developer-joins-github-every-second-as-ai-leads-typescript-to-1/
- Octoverse 2026 coverage **[2nd]**. https://visualstudiomagazine.com/articles/2026/10/29/github-octoverse-agents-started-more-than-40-percent-of-september-pull-requests.aspx
- Li, Zhang, Hassan, *The Rise of AI Teammates in SE 3.0* (AIDev), Jul 2025. https://arxiv.org/html/2507.15003v1
- Faros AI, *AI Productivity Paradox* 2025. https://www.faros.ai/blog/ai-productivity-paradox-report-2025 ; 2026 takeaways: https://www.faros.ai/blog/ai-speed-trap-takeaways
- Jellyfish, *2025 AI Metrics in Review*, Dec 2025. https://jellyfish.co/blog/2025-ai-metrics-in-review/
- Graphite research: https://graphite.com/research/prs-merged-after-minimal-review ; https://graphite.com/research/code-review-by-company-size ; https://graphite.com/research/change-requests-by-pr-size
- Kudrjavets et al., *Do Small Code Changes Merge Faster?*, 2022. https://arxiv.org/abs/2203.05045
- CodeRabbit, *State of AI vs Human Code Generation*, Dec 2025. https://www.coderabbit.ai/blog/state-of-ai-vs-human-code-generation-report
- Swarmia benchmarks. https://help.swarmia.com/guides/benchmarks-and-comparisons
- Meta, improving code review time, 2022. https://engineering.fb.com/2022/11/16/culture/meta-code-review-time-improving/
- GitHub REST: issue event types https://docs.github.com/en/rest/using-the-rest-api/issue-event-types ; reviews https://docs.github.com/en/rest/pulls/reviews ; GraphQL pulls https://docs.github.com/en/graphql/reference/pulls
- Azure DevOps REST 7.1: pull requests https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-requests/get-pull-request?view=azure-devops-rest-7.1 ; threads https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-threads/list?view=azure-devops-rest-7.1 ; iterations https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-iterations/list?view=azure-devops-rest-7.1
