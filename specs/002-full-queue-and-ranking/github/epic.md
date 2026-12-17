**Feature F02** · Full queue and ranking · **Milestones:** M1 · **Priority:** P0

> **This epic is the source of truth for the feature's scope.** Its sub-issues are the outstanding work. Build it with spec-kit: `/speckit-github-pull 3` ([how](https://github.com/wdonaldson/side-car/blob/main/docs/development-model.md#from-epic-to-code-spec-kit)). Change scope here first; acceptance-criterion IDs never change meaning.

## Problem

Waiting time, not reading time, drives review latency. The tail matters most. Reviewers need one ranked list and a single "next PR" action.

## User stories

- **US1 (P1)** As a reviewer, I see every PR waiting on me across both platforms, best first, and press `n` for the next one.
- **US2 (P1)** As a reviewer, I understand why a PR is ranked where it is.
- **US3 (P2)** As a lead, I switch between views (my teams, past p75 wait, unowned agent PRs, over size budget, ready to merge) without building queries.
- **US4 (P3)** As anyone, I search across PRs, repos, work items and comments.

- **US6 (P1)** As a lead, I define teams that span platforms (seeded from GitHub teams and Azure DevOps groups) and map them to repos, so My teams, ownership and Team health use one team model.
- **US7 (P1)** As a reviewer, I open a History view of closed PRs I took part in through this app (merged, closed, completed or abandoned), so I can find what I reviewed, what I said and what the AI found, without seeing every PR ever closed.

## Visuals

From the [walkthrough](https://github.com/wdonaldson/side-car/blob/main/docs/learn/README.md) (sample data). Each caption ends with the deep link to open in `docs/learn/review-queue.html`. Re-take with `scripts/shoot-visuals.sh docs/visuals/F02-full-queue-and-ranking`. The acceptance criteria win where a picture differs.

<table>
<tr><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F02-full-queue-and-ranking/queue-waiting-on-me.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F02-full-queue-and-ranking/queue-waiting-on-me.png" width="420"></a><br><sub>Full queue, default view "Waiting on me": ranked rows with score, risk, size, readiness, AI state and wait against the SLA<br><code>#tab=queue</code></sub></td><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F02-full-queue-and-ranking/queue-why-ranked.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F02-full-queue-and-ranking/queue-why-ranked.png" width="420"></a><br><sub>The action column scrolled to "Why it's ranked here": every signal with its points<br><code>#tab=queue&sel=2&at=text:Ranking and provenance</code></sub></td></tr>
<tr><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F02-full-queue-and-ranking/queue-past-p75.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F02-full-queue-and-ranking/queue-past-p75.png" width="420"></a><br><sub>The "Past p75 wait" attention view<br><code>#view=stale</code></sub></td></tr>
</table>

## Behaviour

- **Score** = the sum of weighted signals, each shown in "Why it's ranked here" with its points:
  - age relative to the team's p75 pickup time;
  - blocking other PRs (stack, or a PR that names it as a dependency);
  - you are a required reviewer or code owner;
  - replies waiting on you;
  - checks state;
  - size (a penalty above the size budget);
  - agent-authored with no owner;
  - AI risk or raised;
  - new commits since your review.

  Weights are Global settings with defaults; the formula is a pure function in `server/ranking`.
- **Views**:
  - My queue: waiting on me, raised by auto-review, replies waiting on me, my teams, my PRs needing action, low-risk fast path.
  - Attention: past p75 wait, unowned agent PRs, over size budget, ready to merge.
  - Sources: GitHub, Azure DevOps, agent-authored, all open.
- **Columns**: score, PR (title, platform, repo, number, ↗ open in source, badges), author (agent and directing human), risk tier, size, merge readiness, AI, waiting time with a bar against the SLA.
- **Keyboard**: `j`/`k` move, `enter` review, `n` next PR, `a` approve (when allowed), `r` request changes, `s` snooze, `x` select, `g` group by, `/` search, `f` Focus, `h` Team health.
- **Search** covers title, repo, number, author, work item and comment text in the cache.
- Selecting a PR fills the action column ([F05](https://github.com/wdonaldson/side-car/issues/6)).

## Acceptance criteria

### US1 Ranked queue
- [ ] **AC-F02-1.1** **Given** fixture data with 50 PRs across 3 GitHub orgs and 2 ADO projects, **when** the user opens Full queue, **then** "Waiting on me" lists exactly the PRs waiting on them, sorted by score descending.
- [ ] **AC-F02-1.2** **Given** any view, **when** the user presses `n`, **then** the top PR of "Waiting on me" is selected and its action column shown.
- [ ] **AC-F02-1.3** **Given** each row, **when** it renders, **then** it shows score, title, platform, repo and number, ↗ open in source, author (agent and directing human), risk, size, merge readiness, AI state and waiting time against the SLA.
- [ ] **AC-F02-1.4** **Given** two PRs with the same score, **when** the queue is sorted, **then** the one that has waited longer comes first, then the lower number, and the order is the same on every render. *(added 2026-12-16 from the spec-kit pull; PO)*
- [ ] **AC-F02-1.5** **Given** draft PRs in the cache, **when** the setting "Show draft PRs" is off (the default), **then** no queue view, count, search result or "next PR" includes a draft, whoever opened it, and the queue says how many are hidden; **when** it is turned on in Settings, **then** drafts are listed with a "Draft" label and are never in "Ready to merge" or the fast path; **and when** a draft is marked ready for review, **then** it joins the queue at the next sync. Both platforms. *(added 2026-12-17; owner decision D13)*

### US2 Why it's ranked here
- [ ] **AC-F02-2.1** **Given** a selected PR, **when** the user opens "Ranking and provenance", **then** every signal that contributed is listed with its points, and the points sum to the score.
- [ ] **AC-F02-2.2** **Given** a ranking weight is changed in Settings, **when** the queue re-renders, **then** scores and order update and the breakdown reflects the new weight.
- [ ] **AC-F02-2.3** **Given** AI findings on a PR, **when** it is ranked, **then** they can add points (raise) but never reduce the risk tier (principle II).
- [ ] **AC-F02-2.4** **Given** a PR whose team has no p75 yet (a new team) or that belongs to no team, **when** it is ranked, **then** it is held to the Global default p75 (24 working hours unless the setting is changed) and its breakdown says so. *(added 2026-12-16 from the spec-kit pull; PO)*

### US3 Views
- [ ] **AC-F02-3.1** **Given** each view in the sidebar, **when** it is selected, **then** its count matches the rows it shows.
- [ ] **AC-F02-3.2** **Given** a PR past its team's p75 wait, **when** the user opens "Past p75 wait", **then** it is listed with its wait and the threshold.

### US4 Search and keyboard
- [ ] **AC-F02-4.1** **Given** text that occurs in a PR title, repo, number, work item or a cached comment, **when** the user presses `/` and types it, **then** the matching PRs are listed.
- [ ] **AC-F02-4.2** **Given** the queue, **when** each listed shortcut is pressed (`j k enter n a r s x g / f h`), **then** it does what the footer says; `a` is ignored while Approve is blocked.

### Performance
- [ ] **AC-F02-5.1** **Given** 500 PRs, **when** the queue re-renders after a sync, **then** it takes under 100 ms on a 2020-era laptop.

### US6 Teams (directory)
- [ ] **AC-F02-6.1** **Given** platform teams and groups, **when** first synced, **then** app teams are seeded from them with their members and the repos they own (CODEOWNERS, branch policies).
- [ ] **AC-F02-6.2** **Given** an app team, **when** a lead adds a member or a repo from either platform, **then** My teams, ownership facts (F17) and Team health use it; the change goes to the Activity log.
- [ ] **AC-F02-6.3** **Given** a team change on the platform, **when** synced, **then** seeded members update and manual changes are kept, with conflicts shown.

### US7 History (owner's decision, 2026-12-16)
- [ ] **AC-F02-7.1** **Given** a PR the user interacted with through this app (reviewed or viewed a file, commented or replied, approved, voted or requested changes, merged, closed or abandoned it, ran an AI review, or snoozed, pinned or assigned it), **when** it is merged, closed, completed or abandoned on GitHub or Azure DevOps, **then** it leaves the queue and appears in History with its final state, when it closed, and what the user did. Closed PRs the user never interacted with through the app never appear.
- [ ] **AC-F02-7.2** **Given** History, **when** opened, **then** it lists newest first, filters by outcome (merged, closed/abandoned), source, repo and date, searches by title, and opens a PR read-only with the user's own comments, votes and the AI findings as they were.
- [ ] **AC-F02-7.3** **Given** a PR in History, **when** it is reopened on the platform, **then** it returns to the queue; History entries are kept for a retention period (setting, default 180 days) and History never causes polling: a closed PR's final state is fetched once.
- [ ] **AC-F02-7.4** **Given** phone, tablet and desktop, **when** History is shown, **then** it uses the shared layout and works the same on both platforms.


- Ties in score sort by waiting time, then by number.
- A PR whose team has no p75 yet (new team) uses the Global default and says so in its breakdown.

## Success measures

- **SC-F02-1** In the pilot lab, "find the top-priority PR" takes under 10 seconds (baseline: the native UIs).

## Out of scope

Grouping and bulk actions are [F08](https://github.com/wdonaldson/side-car/issues/9). The review screen is [F06](https://github.com/wdonaldson/side-car/issues/7).

## Owner decisions (2026-12-16)

Proposed defaults from the spec-kit pull ([#223](https://github.com/wdonaldson/side-car/pull/223)), accepted by the owner:

- **Waiting on me**: I, or a team I'm in, am a requested reviewer (including a re-request after a push), and I haven't responded since the last push. Mentions and unanswered replies are the separate "Replies waiting on me" view.
- **Right-hand column in M1**: the PR details and "Ranking and provenance". F05 adds the actions in M2.
- **Keys that need later features** (`a r s x g`): shown in the footer, disabled, with the reason (for example "arrives with reviewing").
- **History in v0.1**: ships with what M1 records (files viewed, pins, assignments); the M2 interactions add themselves as they land.
- **Default weights**: start from the numbers in the walkthrough prototype (`docs/learn/review-queue.html`), on an unbounded points scale, and are tuned from pilot data.

## Open questions

- Default weights: start from the prototype's, then tune from pilot data.

## Slices

The sub-issues of this epic deliver it; each names the acceptance criteria it covers. The owner closes the epic when every sub-issue is closed and converge reports Converged.

## Execution (spec-kit)

<!-- speckit:execution:start -->
- Spec: [spec.md](https://github.com/wdonaldson/side-car/blob/main/specs/002-full-queue-and-ranking/spec.md) · Plan: [plan.md](https://github.com/wdonaldson/side-car/blob/main/specs/002-full-queue-and-ranking/plan.md) · Data model: [data-model.md](https://github.com/wdonaldson/side-car/blob/main/specs/002-full-queue-and-ranking/data-model.md) · Tasks: [tasks.md](https://github.com/wdonaldson/side-car/blob/main/specs/002-full-queue-and-ranking/tasks.md)
- Pulled and planned 2026-12-16 (PR #223, merged); tasks synced to issues the same day.
- Tasks: 42 in 10 phases, mapped to 18 sub-issues (#39, #40, #41, #155, #192, #317 to #326 and #412 to #414; #320 to #323 are children of #40). Tasks done 22 of 42 (T001 to T006, T008 to T016, T018, T019, T023, T024, T026, T027, T039), issues closed 7 (#39, #41, #317, #319, #321, #322, #323), open 11, bugs open 0.
- Analyze: no CRITICAL findings (re-run after the PO's answers and the owner's defaults).
- Converge: re-run 2026-12-17 against main. Not Converged: three gaps added as T040 to T042 (the details pane's way back, a source offline keeps its rows, the `ranking` logger). Still open as existing tasks: T007, T017 (comment-text proof), T020 to T022, T025, T028 to T032, T033 to T036; T037 and T038 are in flight (History). Mismatch: #320 (T010) is open though its PR #354 merged and the screen proves its counts in #321 (that PR said Refs, not Closes); close it when the owner agrees.
- Scope drift: none open; the owner's decisions 1 to 4 and 10 are on the epic ("Owner decisions (2026-12-16)").
<!-- speckit:execution:end -->









