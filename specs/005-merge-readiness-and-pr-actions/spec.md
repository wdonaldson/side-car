# Feature Specification: F05 Merge readiness and PR actions

**Feature Branch**: `f05-spec` (the planning PR; the build branches are named per task)

**Created**: 2026-12-17

**Status**: Specified (draft for the PO's spec and plan gates). **Planned for M1 only**: readiness and Open in source (#52, #53). The M2 actions are specified here so the acceptance criteria stay whole, and are planned when M1 is built. Nothing is built; tasks are not yet sub-issues

**Input**: Epic #6, pulled with `/speckit-github-pull 6`, scoped by the owner to the read-only v0.1 part

## Source *(mandatory)*

- **Epic**: [#6](https://github.com/wdonaldson/side-car/issues/6), pulled 2026-12-17 (snapshot in `github/`)
- **Milestone(s)**: M1 v0.1 (readiness, Open in source), M2 v0.2 (actions)
- **Walkthrough**: [`#tab=queue&sel=4`](../../docs/learn/review-queue.html#tab=queue&sel=4), [`#review=2&at=text:Submit`](../../docs/learn/review-queue.html#review=2&at=text:Submit), [`#review=2&viewall=1&modal=approve`](../../docs/learn/review-queue.html#review=2&viewall=1&modal=approve)
- **Plan, data model, tasks**: [plan.md](plan.md), [data-model.md](data-model.md), [tasks.md](tasks.md). The epic's Execution block and the board status are not written yet: they wait for the PO's approval of this plan.
- **What this plan covers**: the sub-issues [#52](https://github.com/wdonaldson/side-car/issues/52) (readiness checklist and the action column, read-only) and [#53](https://github.com/wdonaldson/side-car/issues/53) (Open in GitHub / Azure DevOps on every PR surface). Both carry the `blocked` label for [#40](https://github.com/wdonaldson/side-car/issues/40) (the Full queue screen), which is open but whose screen, rows and details are built on `main`; the PO decides whether to lift it (question D6).
- **Not covered, specified only**: [#54](https://github.com/wdonaldson/side-car/issues/54) (the connector write path), [#55](https://github.com/wdonaldson/side-car/issues/55) (single-PR actions), [#83](https://github.com/wdonaldson/side-car/issues/83) (confirm every public action), [#135](https://github.com/wdonaldson/side-car/issues/135) (action naming, confirmations and undo). They keep their ACs below and are planned when M1 is built.
- **Built already**: the Full queue screen and its right-hand details column with a first merge-readiness list computed in the browser from the row ([`QueueDetail.tsx`](../../web/src/sections/ranking/QueueDetail.tsx), F02), the `OpenInPlatform` link and the row's ↗ (F02, F18), the platform-neutral PR model with `checks[].required`, `policies[]`, `reviewers[].required`, `votes`, `mergeable` and `workItems` (F01), GitHub branch protection and rulesets and Azure DevOps policy evaluations read by the connectors (F01), the criteria catalogue's `readiness.*`, `checks.*`, `approvals.*` and `workItem.linked` facts (F17), the `facts` section's provider pattern (F03, F17), and the shell's shortcut table with its "disabled, with the reason" entries (F18).

## Constitution check *(mandatory)*

- **I. An approval means a person read the change**: nothing in M1 approves. Approve is shown disabled in the action column and says why. In M2 the Approve unlock is `review`'s one approval policy, enforced again server-side in `actions`; the readiness checklist feeds it only one input (required checks green, AC-F05-2.2) and never relaxes the "every file viewed" rule. A PR being ready to merge never makes a PR approvable.
- **II. AI is advisory**: the column shows the PR's one explicit AI state (findings, none, not run, skipped with the reason; never "clean"). The AI summary slot stays a labelled placeholder until F10 supplies a summary. No AI fact feeds readiness: `readiness.*` are derived from platform data only (ADR-0012).
- **III. GitHub holds the scope; the loop closes there**: the ACs below are the epic's, with its IDs and wording. Questions D1 to D7 are raised here for the owner; none changes an AC id or its wording. Every task becomes a sub-issue once the PO approves; the two existing slices (#52, #53) are the ones M1 delivers.
- **IV. Nothing posts without a click**: M1 has no write path at all: the column's action buttons are disabled with a reason, and a request-log proof over both mocks shows that opening the queue, selecting a PR and viewing its readiness make reads only (FR-014). M2's confirmation and action-id rules (AC-F05-2.3, 2.6, SC-F05-1) are carried unchanged.
- **V. Safe by construction**: check names, policy names, thread text and work-item titles are untrusted text: rendered as text, truncated, never as markup, never logged, never used to build a URL. The Open-in-source URL is built from the source's address and the PR's key and number, never from PR text.
- **VI. Both platforms or it isn't done**: every checklist line and the link are proven over both mocks. Where the platforms differ (branch protection and rulesets against branch policies, status checks against build policies, code-owner review against required reviewers, conversation resolution against comment requirements) the Platform notes name the concept and what is shown when a platform lacks it or does not say.
- **VII. Built to grow**: readiness is a **fact provider** in `facts` (ADR-0012: derived PR facts), so the queue's "Ready to merge" view, Focus's "ready to merge" need, the action column and the Approve gate read one answer through the criteria engine. A new requirement kind is a new line in one pure function, not a change across the codebase.
- **VIII. Calm by default**: the checklist is collapsed to one word ("ready", "not ready", "not known") with the detail a click away, as in the prototype; lines are icons and short words, not sentences; an unmet line says what is left in a few words.
- **IX. Evidence over assertion**: every AC and the success measures have a planned proof ([plan.md](plan.md#proof-for-every-ac)); screenshots come from the running app on fixture data.
- **X. Proven by section** and **XI. Transparent by default**: the readiness function is written test-first in `facts` over a table of cases for each platform; the proof suite is `e2e/facts` for the checklist and `e2e/ranking` for the column; readiness work logs under `prdash:facts:readiness` with counts and causes, never PR text.
- **XII. Every screen, every device**: the column is built from the shared primitives and proven at 390, 768 and 1440; at 390 it is a page of its own with Back (F18 narrow layout); touch targets are at least 44 px; checklist lines wrap, they do not clip.

## Visuals *(mandatory for anything a user sees)*

| View | What it shows |
|---|---|
| ![The action column](../../docs/visuals/F05-merge-readiness-and-actions/action-column.png) | The action column: Open in source, merge readiness checklist and actions. Deep link `#tab=queue&sel=4`. |
| ![Approve blocked](../../docs/visuals/F05-merge-readiness-and-actions/approve-blocked.png) | Approve disabled with what is left ("view every changed file first"). M2. Deep link `#review=2&at=text:Submit`. |
| ![Approve confirmation](../../docs/visuals/F05-merge-readiness-and-actions/approve-confirm.png) | Confirm before posting: what happens, who sees it, can it be undone. M2. Deep link `#review=2&viewall=1&modal=approve`. |

The acceptance criteria win where a picture differs. In M1 the prototype's action buttons are present but disabled with their reason, and the checklist shows the unknown state the prototype never needed. Retake with `scripts/shoot-visuals.sh docs/visuals/F05-merge-readiness-and-actions`.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See at a glance whether a PR can merge and what blocks it (Priority: P1, M1)

A reviewer selects a PR and the action column shows a "Merge readiness" section: one word in its header, and a checklist of what the platform's own merge box would say. Required checks are shown apart from optional ones, approvals are counted against what the branch requires, and unresolved threads, conflicts, the accountable human and the linked work item complete the list. What the platform does not say is shown as not known, with the cause.

**Why this priority**: it is the question a reviewer asks of every PR, and today it costs a click into the native page. The queue's "Ready to merge" view, Focus's "ready to merge" need and the Approve gate all rest on the same answer, so it must be right and be one answer.

**Independent Test**: on the fixture set (both mocks, with branch protection, rulesets only, rules hidden from the token, and policies blocking and optional) open `#tab=queue`, select each PR and compare the checklist with the platform mock's own merge state; filter "Ready to merge" and compare its rows with the checklists.

**Acceptance Scenarios** (IDs from the epic; never renumber):

- **AC-F05-1.1** **Given** every fixture PR on both platforms, **when** the readiness checklist renders, **then** it matches the platform's own merge box: required versus optional checks, approvals against the requirement, unresolved threads, conflicts, accountable human, work item.

Further scenarios (not epic ACs, so they carry no ID; each is proven in the same suite):

- A required check that has not reported yet is waiting, not met and not unknown; a failing optional check is listed under optional and does not change "ready".
- A repository whose branch rules the token cannot read shows "Required checks: not known (the token cannot read this repository's branch rules)" and the PR is "not known", never "ready" and never "not ready" for that reason alone (D2).
- A PR with no required checks and no approval requirement, and nothing else against it, is ready: "none required" is met.
- The same PR shown in the queue row, the Ready to merge view, the column and a Focus card gives one answer, because every one of them reads the same fact.

---

### User Story 2 - Act on a PR from the action column (Priority: P1, M1 shows, M2 acts)

A reviewer sees Review, Approve, Request changes, Merge when ready, Snooze and Reassign (or Assign owner) in the action column. In M1 each is present and disabled, with the reason; in M2 each acts, and anything public asks first.

**Why this priority**: the column is where a decision becomes an action. Showing the controls now, honestly disabled, keeps the layout and the keys stable and tells users what is coming, without a button that pretends to work.

**Independent Test**: M1: select a PR and read each disabled control's reason (tooltip, popover on touch, accessible description); press the key of a disabled action and see it listed as disabled, doing nothing; check the mocks' request logs for writes. M2: approve a PR with unviewed files, with its own PR, with red required checks; confirm and cancel a merge.

**Acceptance Scenarios**:

- **AC-F05-2.1** **Given** a PR with unviewed files, **when** the action column renders, **then** Approve is disabled and says what is left ("view every changed file first (1 of 3 viewed)").
- **AC-F05-2.2** **Given** each other blocked case (own PR, accountable owner, required checks not green), **when** the column renders, **then** Approve is disabled with that reason.
- **AC-F05-2.3** **Given** any public action (vote, merge, auto-merge, nudge, reviewer change, posted finding), **when** the user triggers it, **then** a confirmation says what happens, who sees it and whether it can be undone; `↵` sends and `esc` sends nothing.
- **AC-F05-2.4** **Given** Merge when ready, **when** confirmed, **then** GitHub auto-merge or ADO auto-complete is set and shown on the PR.
- **AC-F05-2.5** **Given** the user approved at commit A, **when** the author pushes commit B, **then** the PR shows that the approval predates the new commits.
- **AC-F05-2.6** **Given** any action, **when** the platform responds, **then** the UI reflects the response, including errors, and nothing posts without a click.

M1 delivers the disabled-with-reason presentation of this story (FR-012, FR-013). None of the six ACs is proven in M1; they are proven by #54, #55, #83 and #135.

---

### User Story 3 - Open the PR in its own platform from anywhere (Priority: P1, M1)

Wherever a PR is shown, the user can open it in GitHub or Azure DevOps in a new tab, and the app never navigates away.

**Why this priority**: the native page must always be one click away; it is the safety net for everything the app does not yet do.

**Independent Test**: on the fixture set, find every place a PR is shown and click each platform link; check the new tab's address and that the app tab did not move.

**Acceptance Scenarios**:

- **AC-F05-3.1** **Given** the action column header, review header, review box, every Focus card and every queue row, **when** each renders, **then** Open in GitHub / Azure DevOps is present and opens the right URL in a new tab.

M1 builds and proves the queue row and the action column header, and gives every other surface one component and one URL builder to use. The review header and review box are proven by F06's PR, and the Focus cards by F03's, as F18 does for its screen hand-offs (FR-015, question D4).

---

### Edge Cases

- **Branch protection changes while the PR is open** (epic): readiness updates on the next sync; the checklist shows nothing the cache did not read.
- **A merge fails on the platform (race with another merge)** (epic, M2): the error is shown and the PR stays in the list.
- **The token cannot read the branch rules**: GitHub shows classic branch protection only to a repository admin; rulesets are readable by anyone who can read the repository. When neither answers, the requirement is not known, which is different from "nothing is required". The checklist says so and what to do (D2).
- **Draft PR**: the platform will not merge a draft, so the checklist adds one line, "Draft", unmet. It is shown only for a draft.
- **A required check has no run yet**: waiting (the platform's "expected"). A run superseded by a newer run of the same name is not counted. A skipped or neutral required check counts as met, as the platforms count it.
- **Approvals given on an older commit**: counted as the platform counts them, which depends on its "dismiss stale approvals" setting; where the setting is not known the line says so.
- **Changes requested**: shown on the approvals line and counted against it as the platform does (a standing change request blocks on both platforms when approvals are required).
- **Conversation resolution is not required** on the platform: open threads are still listed, marked "does not block", and do not change readiness.
- **An agent PR with no accountable human**: the line is unmet and says to assign one; before F04 supplies the fact it reads "not known yet".
- **No linked work item on GitHub**: GitHub does not require one; the line is informational ("none linked"), unless a policy makes it required (Azure DevOps).
- **The PR URL cannot be built** (a source address that is not an http or https address): the link is absent, not broken, and the log says which source.
- **No data at all** (a PR the cache holds without its checks, a platform that is down): every line reads "not known" with the cause; the generic empty and offline states are F18's ([#679](https://github.com/wdonaldson/side-car/issues/679)).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The action column MUST contain, in this order: a header (title, repo and number, risk tier, Open in source); the action buttons; the AI state (and the AI summary placeholder); "Merge readiness"; "Ranking and provenance". Merge readiness and Ranking and provenance are collapsed sections whose header shows one word and the score (as the prototype does).
- **FR-002**: "Merge readiness" MUST list: Required checks, Approvals, Threads, Conflicts, Accountable human, Linked work item, in that order, each with a state icon, a short label and a short text; plus "Draft" (only when the PR is a draft) and "Branch up to date" (only when the platform requires it and says so).
- **FR-003**: Each line MUST be one of **met**, **not met**, **waiting** (a requirement that can still be met without anyone acting: a check running) or **not known**, and the section header MUST be one of **ready**, **not ready** or **not known**. A line or section the platform did not say anything about MUST be **not known** with the cause in words, never met, never a count of zero, never a good state (the project rule: unknown stays unknown).
- **FR-004**: Required checks MUST list the checks the platform requires and their state, and MUST list optional checks apart, labelled optional. Optional checks MUST NOT change the line's state or the section's. "None required" MUST be a met line. Where which checks are required is not known (the token cannot read the rules), the line MUST be **not known** and MUST still list the checks that exist, marked "required status not known".
- **FR-005**: Approvals MUST show the approvals the PR has against the requirement: the count the branch or ruleset requires (GitHub), the minimum number of reviewers (Azure DevOps), and, on both, the required reviewers and code-owner reviews by name or team with their own state. It MUST show a standing change request. It MUST count what the platform counts, per the platform's own settings on stale approvals and on the author's own vote.
- **FR-006**: Threads MUST show the unresolved count of what the platform counts as a thread to resolve (GitHub review threads, never issue comments; Azure DevOps active comment threads) and MUST say whether resolving them is required ("does not block" when it is not).
- **FR-007**: Conflicts MUST come from the platform's own mergeability, and MUST be **not known** while the platform has not computed it.
- **FR-008**: Accountable human MUST read the `author.accountableHuman` fact (F04); Linked work item MUST read `workItem.linked`. Both are informational: they MUST NOT change "ready" unless a platform requirement makes them so (an Azure DevOps work-item policy that blocks), in which case the line says "required by policy" (question D1).
- **FR-009**: Readiness MUST be computed by **one pure function** in `facts` from the cached PR detail, and MUST be a **fact provider**: it fills `readiness.ready`, `readiness.conflict`, `readiness.mergeable`, `checks.required`, `checks.failingNames`, `approvals.count`, `approvals.required`, `approvals.remaining`, `approvals.changesRequested` and `workItem.linked` for the criteria engine. The queue row, the queue's views and counts, Focus, the action column and (in M2) the Approve gate MUST read that one result; none may recompute it.
- **FR-010**: `readiness.ready` MUST be true only when every requirement the platform states is met, false when any is not met or still waiting, and unknown otherwise (a requirement is unknown, nothing is unmet). A PR that is a draft is never ready.
- **FR-011**: The row's existing fields (`checks`, `approvals`, `openThreads`, `conflict`) MUST be derived from the same result, so a row and its column cannot disagree. `checks` MUST gain an `unknown` value, distinct from `none` (nothing required).
- **FR-012**: In M1 each action control (Review, Approve, Request changes, Merge when ready, Snooze, Reassign or Assign owner) MUST be present and disabled with its reason, using the shell's disabled-with-reason pattern: visible, not focusable as an action, the reason in a tooltip (a popover on touch) and in the accessible description, and the key listed as disabled in the footer and the shortcut sheet. The reason in M1 is "arrives with reviewing (v0.2)" (question D3).
- **FR-013**: A disabled control MUST NOT send a request, queue an intent or log an action. When M2 enables a control, the same component renders it; no layout moves.
- **FR-014**: M1 MUST have no write path: no code in the readiness, the column or the link may hold the connector write port, and a test over both mocks' request logs MUST show that opening the queue, selecting a PR, expanding readiness and clicking Open in source make no write.
- **FR-015**: Open in GitHub / Open in Azure DevOps MUST be present on: the queue row (the ↗ beside the card), the action column header, the review header, the review box and every Focus card (and, already built, History). Each MUST be the shared `OpenInPlatform` component, MUST open in a new tab with `rel="noopener noreferrer"`, and MUST NOT navigate the app. It MUST be a link, not a button.
- **FR-016**: The link's address MUST come from one builder over the source's address, the PR's repository and number, for both platforms, including self-hosted addresses (GitHub Enterprise Server, Azure DevOps Server) and encoded names; it MUST accept http and https addresses with a host, and nothing else; it MUST NOT contain PR text.
- **FR-017**: The checklist MUST render from the server's `readiness` result on the queue item; the web MUST NOT derive readiness from the row. A PR the server has no readiness for shows "Merge readiness: not known" with the cause.
- **FR-018**: At 390 px the column MUST be a page of its own with Back (F18), checklist lines MUST wrap, and every target MUST be at least 44 px.
- **FR-019**: Working out readiness for 500 PRs MUST add no more than the existing queue's budget: it is computed once per changed cached PR, inside the queue's per-PR kept answer, and a warm read of the list stays under the F02 budget (`server/test/queue-500.test.ts`).
- **FR-020** (M2, carried from the epic): every public action MUST confirm first (what happens, who sees it, can it be undone), MUST be sent only through `actions` with a click-minted action id, and MUST show the platform's response including errors; an approval MUST record the head commit it was given on and MUST show when the head moves after it.

### Key Entities

- **Readiness**: a derived, never stored, value per PR: the overall state, the ordered lines, the blockers and the causes of anything not known ([data-model.md](data-model.md)). Served on the queue item; filled into the fact snapshot.
- **Readiness line**: one requirement (checks, approvals, threads, conflicts, accountable human, work item, draft, up to date) with its state, whether it gates readiness, and the items behind it (the checks, the required reviewers).
- **Merge rules**: what the platform requires of a PR into its target branch (GitHub branch protection and rulesets, Azure DevOps branch policies), as the connector read them, with a marker for what it could not read.
- **PR link**: the address of the PR on its platform, built once from the source and the PR.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-F05-1** (the epic's, proven in full in M2) Zero posts without a recorded user action id, audited in tests. In M1 the audit shows zero writes of any kind from this feature (FR-014).
- **SC-001**: Over the readiness fixture set (every case in the plan's table, both platforms), the checklist's outcome equals the platform mock's own merge state for 100% of PRs, and no PR whose platform said nothing is shown as met.
- **SC-002**: The queue's "Ready to merge" count equals the number of PRs whose column header says "ready", on every fixture, with drafts shown and hidden.
- **SC-003**: From selecting a PR to reading whether it can merge and what blocks it takes no click beyond the selection for a PR that is not ready (the first blocker is in the collapsed header's detail on hover and in the section once opened) and one click for the full list.

## Platform notes *(when GitHub and Azure DevOps differ)*

| Concept | GitHub | Azure DevOps | What the app shows |
|---|---|---|---|
| Where the rules are | Branch protection (classic; only a repository admin can read it) and rulesets (anyone who can read the repository) | Branch policies, evaluated per PR (`policy/evaluations`) | "Merge rules" read from either; "not known" when the token cannot read them |
| Required checks | Required status checks (by name) | Build policies and status policies that block | The required checks by name with state; the others under "optional" |
| Optional checks | Any check not named by a rule | A policy that does not block, and statuses posted to the PR | Listed apart, labelled optional, never gating |
| Approvals | Required approving review count; code-owner review; dismiss stale approvals on push | Minimum number of reviewers (with whether the author's vote counts and whether a push resets votes); required reviewers (with path filters) | "n of m", the required reviewers by name with state, a standing change request |
| Threads | Required conversation resolution (review threads only) | Comment requirements (active threads) | The unresolved count, and whether it blocks |
| Conflicts | `mergeable` (computed lazily; unknown at first) | `mergeStatus` (succeeded, conflicts, or not yet) | Conflict, none, or "not known yet" |
| Branch up to date | "Require branches to be up to date" on required checks | not a separate gate | A line only where the platform requires it |
| Linked work item | Closing issue references (optional) | Linked work items; a policy may require one | Informational; "required by policy" where the policy blocks |
| Auto-merge (M2) | Auto-merge | Auto-complete | The platform's own word on the button, "Merge when ready" in the app |
| Open in source | `https://<host>/<owner>/<repo>/pull/<n>` | `<organisation address>/<project>/_git/<repo>/pullrequest/<n>` | "Open in GitHub" / "Open in Azure DevOps" |

The app says "merge readiness", "required reviewer" and "required check", and shows a platform's own word only where the platform is named.

## Backlog *(mandatory)*

| Issue | Slice | Milestone | ACs | In this plan |
|---|---|---|---|---|
| [#52](https://github.com/wdonaldson/side-car/issues/52) | Merge readiness checklist and action column (read-only) | M1 | AC-F05-1.1 (and the disabled presentation of US2) | yes |
| [#53](https://github.com/wdonaldson/side-car/issues/53) | Open in GitHub / Azure DevOps on every PR surface | M1 | AC-F05-3.1 | yes |
| [#54](https://github.com/wdonaldson/side-car/issues/54) | Connector write path: actionId-gated posting for comments, votes, merges | M2 | AC-F05-2.6, SC-F05-1 | no |
| [#55](https://github.com/wdonaldson/side-car/issues/55) | Single-PR actions: approve, request changes, merge when ready, snooze, reassign | M2 | AC-F05-2.1, 2.2, 2.4, 2.5 | no |
| [#83](https://github.com/wdonaldson/side-car/issues/83) | Confirm every public action: what happens, who sees it, can it be undone | M2 | AC-F05-2.3 | no |
| [#135](https://github.com/wdonaldson/side-car/issues/135) | Action naming, confirmations and undo | M2 | UX-17, UX-25, UX-27 | no |

New slices this plan adds (none changes an AC): the readiness foundation (the connector reads, the neutral model's additions, the `readinessOf` function and its provider, the queue's use of it) and the proofs, visuals and convergence; see [tasks.md](tasks.md#slices-to-tasks).

## Out of scope

- Every write: approve, request changes, merge when ready, reassign, assign owner, snooze, confirmations, undo (M2: #54, #55, #83, #135). Snooze is also local state owned by F03.
- The Approve unlock rule and the viewed-file count (F06's viewed marks and `review`'s approval policy, M2).
- Bulk versions of these actions ([F08](https://github.com/wdonaldson/side-car/issues/9)).
- The AI summary text (F09, F10) and the accountable-human fact (F04); the column shows their slots and states.
- The review screen's header and box and Focus's cards (F06, F03): they use the component and the fact this feature builds.
- Re-running checks and the other platform writes the prototype's bulk panel lists.

## Assumptions

- Readiness reads only what sync cached (the PR detail the connectors return); it adds no read of its own at view time.
- Gating means a platform requirement. The app adds no requirement of its own to "ready" (the high-risk tier's extra approval in the prototype is a review policy, M2, not a merge requirement).
- The accountable-human line before F04 reads "not known yet", as the queue's details already do.
- Contract versions are not bumped before v0.1 (owner decision D8 on an earlier plan); the additions to the neutral model are additive, and the baseline is refreshed with `contracts:update`.
- Chromium only until the cross-browser pass (#442).

## Open questions *(new; none changes an AC id or wording; defaults apply until the owner answers)*

1. **D1. What gates "ready".** The platform's own requirements only (checks, approvals, required reviewers, resolved threads when required, no conflict, not a draft, and a blocking work-item policy). Accountable human and a linked work item are shown on the checklist but are informational, as `readiness.ready` is described in the catalogue. *Recommendation*: platform requirements only.
2. **D2. When the branch rules cannot be read.** *Recommendation*: the line and the section say "not known", the checks that exist are still listed, and "Ready to merge" leaves the PR out (an unknown is never guessed in). The alternative, treating every check as required (as the queue does today), turns a missing admin right into false "not ready".
3. **D3. The reason the action buttons give in M1.** *Recommendation*: one honest reason on every control, "arrives with reviewing (v0.2)", rather than the specific blockers Approve will have in M2 (unviewed files, own PR, red checks). The checklist already shows the checks and approvals, and the specific reasons need the viewed-file state and the approval policy, which are M2.
4. **D4. How #53 closes.** *Recommendation*: M1 builds and proves the queue row and the column header, and builds the one component and one URL builder; the review header, the review box and the Focus cards are proven by F06's and F03's PRs (their specs already require Open in source), and #53 closes when the queue row and column are proven, with the other three surfaces recorded in F03's and F06's task lists.
5. **D5. Fetching required-ness from GitHub's GraphQL.** Whether the connector may read each check's "is required" flag and the PR's review decision and merge state through GraphQL (readable without admin) instead of inferring them from branch protection, which hides itself from a token that is not an admin. The plan's spike (T004) confirms it against the API; *recommendation*: yes if the spike confirms it, since it closes the largest "not known" on GitHub without asking for more rights.
6. **D6. The `blocked` label on #52 and #53.** Both name #40 (Full queue screen) as the blocker. #40 is open but its screen, rows and details are on `main`. *Recommendation*: lift the label from #52 and #53 when this plan is approved.
7. **D7. Draft PRs in the checklist.** *Recommendation*: a "Draft" line, unmet, only for a draft (the platform's own merge box says so); drafts are still hidden from the queue by default (AC-F02-1.5).

## Not in the epic, listed so they are not lost

- A note on the epic from F01 (#266): the `@TM-WRITE-IMPORT` guard bans the write port's names outside `actions` and the contracts; F05's platform write adapters live in `connectors/adapters`, so M2 needs a task to allow that folder in the guard, and only that folder. Recorded as an M2 task in [tasks.md](tasks.md#later-m2-not-built-from-this-plan).
- The prototype's "high-risk tier: 2 incl. code owner" in the approvals line is a risk-tier approval policy (F04, M2), not a platform requirement; it is not shown in M1.
- Reading the auto-merge state (`readiness.autoMergeOn`) is needed by AC-F05-2.4 in M2 and by Focus's "Your PRs" pills; it is a connector read task listed under M2.
