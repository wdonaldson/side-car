# Development model

How work goes from an idea to a release, for the owner, human contributors and coding agents working in parallel. The model follows what has worked in agent-heavy open-source projects:
- a short router file for agents
- skills per area
- claim-by-draft-PR
- every rule named with the check that enforces it
- milestones as releases

## Where things live

Each kind of information has one home. When two places disagree, the home wins and the other gets fixed.

| What | Home | Updated when |
|---|---|---|
| Why the product exists, who it is for, what success means | [docs/vision.md](vision.md) | The goals change |
| **Scope and outstanding work**: what each feature does (behaviour, visuals, acceptance criteria) and the work left | The feature's **epic and its sub-issues** on the [project board](https://github.com/users/wdonaldson/projects/1) ([index](features/README.md)) | By the owner, before code changes scope |
| How a feature is being built: spec, plan, tasks | `specs/<NNN-feature>/` (spec-kit), pulled from the epic | In the PR that builds it |
| Principles every spec, plan and PR must meet | [The constitution](../.specify/memory/constitution.md) | By an owner-approved `constitution` PR |
| Walkthrough visuals for each feature | `docs/visuals/<Fnn-feature>/` | When the walkthrough changes (`scripts/shoot-visuals.sh`) |
| How the system is built | [docs/architecture.md](architecture.md) | In the same PR that changes the structure |
| Decisions and their reasons | [docs/adr/](adr/README.md) | A decision is made or reversed (new ADR, never edit an accepted one's decision) |
| What is being built, by whom, in what order | [Project board](https://github.com/users/wdonaldson/projects/1) and issues | Continuously |
| What ships in which release | [Milestones](https://github.com/wdonaldson/side-car/milestones) | At planning, and when an issue moves |
| The short public summary | [ROADMAP.md](../ROADMAP.md) | When a milestone closes or scope changes |
| Rules for agents | [AGENTS.md](../AGENTS.md) and [skills/](../skills/README.md) | When a rule or a check changes |
| Rules for humans | [CONTRIBUTING.md](../CONTRIBUTING.md) | Same |

Local, uncommitted notes go in `plan/` (gitignored). Never treat them as the source of truth.

## Work items

| Type | Label | What it is | Example |
|---|---|---|---|
| Epic | `type:epic` | One per feature. **Its body is the feature definition** and its sub-issues are the outstanding work. Never closed by a PR. | F03 Focus |
| Feature | `type:feature` | A slice of an epic a user can see. One PR. | Focus: your own PRs that need action |
| Task | `type:task` | Work with no user-visible change: tooling, refactors, tests, docs. One PR. | Spec lint check |
| Bug | `type:bug` | Something an acceptance criterion says should work and doesn't. Filed in GitHub, never only noted in a file; a sub-issue of the feature's epic, naming the AC ID. | |
| Decision | `needs-decision` label on any type | The owner must decide before work starts. | Tech stack (ADR-0001) |

Every feature and task is a **sub-issue of its epic**. Every issue has an `area:*` label and a milestone, or `Later` if it isn't scheduled.

### Agent-ready

An issue gets `agent-ready` when an agent could finish it without asking. That means it has:
1. a link to the spec section it implements;
2. acceptance criteria as a checklist;
3. what is out of scope;
4. a test plan;
5. what evidence the PR must show;
6. no open `needs-decision`.

The owner or a refining agent adds the label after checking those six things. Dependencies are separate: an issue with any open `Blocked by #N` also carries `blocked`, and the label comes off when the last dependency closes. **Ready to pick = `agent-ready` and not `blocked`.** `skills/prdash-specs/SKILL.md` describes how to write issues that pass.

## The board

The project uses GitHub's Feature release template.

| Field | Values | Meaning |
|---|---|---|
| Status | Backlog → Ready → In progress → In review → Done | `Ready` means `agent-ready` and not `blocked` |
| Priority | P0, P1, P2 | P0: the milestone can't ship without it. P1: should ship. P2: may slip. |
| Size | XS, S, M, L, XL | XS under an hour, S half a day, M a day or two, L most of a week, XL: split it |
| Milestone / Release | M0 … M5, Later | One release per milestone |
| Area | from the `area:*` label | For parallel work without collisions |

Views:
- **Prioritized backlog**: Status ≠ Done, sorted by milestone, then priority.
- **Status board**: columns by Status.
- **Roadmap**: by milestone.
- **Agent queue**: label `agent-ready`, not `blocked`, no assignee, current milestone.
- **Needs decision**: label `needs-decision`.

## Milestones

| Milestone | Release | Outcome |
|---|---|---|
| <a id="milestone-0"></a>M0 Foundations | – | Stack decided, repo scaffolded, `npm run ci` gate, claim and triage bots, fixtures. Agents can work safely in parallel. M0 epic: [#1](https://github.com/wdonaldson/side-car/issues/1). |
| M1 Read-only queue | v0.1 | Focus and Full queue across GitHub and ADO, ranked, with provenance and merge readiness, opening each PR in its source. Credentials and SQLite in place. |
| M2 Review in the app | v0.2 | Diff, inline comments, drafts, submit review, conversations, "changes since my last review". |
| M3 Agentic review | v0.3 | Worktrees, `claude -p`, prompts, findings, auto-detect and auto-review rules, Raised in Focus. |
| M4 Bulk and scoped settings | v0.4 | Grouping, bulk actions, the full settings cascade and per-scope credentials, more engines. |
| M5 Team health and pilot | v0.5 | Queue metrics, Team health, nudges and digest, the pilot measurement kit. |

A milestone closes when all its P0 and P1 issues are Done. Then the owner tags the release and updates ROADMAP.md, and P2 leftovers move to the next milestone.

## Phase 1: a standalone local tool

The product is a tool each developer runs on their own machine; nothing is hosted. The only server-side automation is this repository's own GitHub Actions, which check contributors' pull requests the same way `npm run ci` does locally.

## From epic to code (spec-kit)

**GitHub holds the scope; spec-kit builds it; the loop closes in GitHub** ([constitution](../.specify/memory/constitution.md), principle III).

```
GitHub project                         this repo (spec-kit)
──────────────                         ────────────────────
Epic Fnn (definition, visuals, ACs) ──/speckit-github-pull──▶ specs/<NNN-feature>/spec.md
   │                                                          /speckit-clarify   (questions go back to the epic)
   │                                                          /speckit-plan      (checked against the constitution)
   │                                                          /speckit-tasks
sub-issues ◀──────────────/speckit-github-sync────────────── tasks.md (every task gets its #N)
   │                                                          /speckit-implement (one PR per issue, Closes #N)
closed by merged PRs ◀─────────────────────────────────────── /speckit-converge  (gaps → sub-issues, bugs → type:bug)
Execution block + board Status ◀──/speckit-github-sync──────── progress, converge result, scope drift
```

1. **Define (owner, in GitHub).** The epic body is the feature: problem, user stories, visuals from the walkthrough, behaviour, Given/When/Then ACs with IDs, edge cases, platform notes, success measures. Slices are sub-issues. F00 Architecture foundation goes first.
2. **Pull.** `/speckit-github-pull <epic>` snapshots the epic and sub-issues into `specs/<NNN-feature>/github/` and writes `spec.md` from them, keeping every AC ID. The epic moves to *In progress*.
3. **Clarify and plan, with two review gates.** `/speckit-clarify` for open questions (answers that change scope go to the epic first). **Gate 1:** the owner or PO approves `spec.md` before planning. Then `/speckit-plan`, which must pass the constitution check. **Gate 2:** the owner or PO approves the plan before tasks are generated. These are the review gates of spec-kit's Full SDD Cycle workflow (`.specify/workflows/speckit/workflow.yml`). Spec and plan land in a planning PR for the feature (`Refs #<epic>`), and merging it passes both gates.
4. **Tasks and analyze.** `/speckit-tasks`, then `/speckit-analyze` (spec, plan and tasks agree; every AC has a task; no CRITICAL findings), then `/speckit-github-sync` (it runs as a hook): each task is linked to an existing sub-issue or becomes a new one. `tasks.md` never holds work that isn't in GitHub. No code for a feature is written before its tasks are synced.
5. **Implement.** Each issue follows the [flow of one change](#flow-of-one-change): claim, build, `Closes #N`, evidence, review, merge. Merging closes the task in GitHub.
6. **Converge, then repeat.** `/speckit-converge` compares the code with the spec, plan and tasks and appends every unmet, partial or contradicting item to `tasks.md` as a new task (it never rewrites existing tasks or touches code); sync turns them into sub-issues, and defects become `type:bug` issues with the failed AC ID. Implement those, then converge again. The loop ends only when converge reports **Converged** with no findings; that is what makes the feature complete, not a closed task list. Run it at the end of every user story phase and at the end of the feature.
7. **Close.** When every sub-issue is closed and converge reports Converged, the spec's status becomes Shipped and the owner closes the epic.

`/speckit-github-pull` and `/speckit-github-sync` come from our own spec-kit extension, `extensions/github-loop` (installed as `github-loop`, with the old command names kept as aliases). Its id is not `github` because the spec-kit catalog has an unrelated extension of that name, and `specify extension update` would replace ours with it (#218). To change it, edit `extensions/github-loop` and reinstall: `specify extension remove github-loop --force && specify extension add --dev extensions/github-loop`, then copy any `.claude/skills/speckit-github-*/SKILL.md` that became a symlink into a real file (a Windows checkout cannot follow it; `scripts/test/speckit-extension.test.ts` checks).

**Scope drift** (the spec needs something the epic doesn't say) is never fixed in the spec alone: sync comments on the epic and adds `needs-decision`; the owner updates the epic; the feature is re-pulled.

## The loop on F00: the trial (T070)

F00 was the first feature taken through the whole loop (pull, plan, tasks, sync, implement, converge) as a trial of the process itself. Where it stands, and what the trial taught:

**Converge rounds.**

| Round | When | Result |
|---|---|---|
| 1 | 2026-12-16, on `main` at 370c963 (#222) | Not Converged. 12 findings: 5 missing, 7 partial, none contradicting or unrequested. 10 were already carried by an open task; 2 became new tasks (T071 declare AC-F00-3.2 as a `check` proof, T072 lint `console.*`). T073 (the AC-F00-2.2 proof, #264) and T074 (the UnitOfWork, #271) were appended afterwards. |
| 2 | 2026-12-16, on `main` at fe0d26d, after every open F00 PR had merged (#336) | Not Converged. 6 findings: 2 missing, 4 partial. All 12 findings of round 1 are built and proven. 4 became new tasks (T075 the traceability report with per-test status, T076 `npm run evidence`, T077 `prdash` on the path, T078 `dev.ts`), all found by the first quickstart run; 2 are carried by open tasks (T034 edition capabilities, T073 the AC-F00-2.2 proof). 27 of 28 ACs have a proof. Round 3 runs when those are built. |
| 3 | 2026-12-17, on `main` after T075, T077 and T078 merged (T076 in review) | Not Converged. 3 findings: 1 missing, 1 partial, 1 decision. All four round-2 tasks are built (T076 in review). 2 became new tasks (T079 foreground mode, which the spec's "PM2 not installed" edge case promises and the owner decided to build; T080 `npm run test:section`); 1 was settled by amending ADR-0008 (`dev.ts` is the fixture dev server, #343). 2 are carried by open tasks and blocked on later features: T073 (AC-F00-2.2) on the F02 Full queue and F03 Focus screens, T034 (edition capabilities) on F01. 27 of 28 ACs have a proof. Round 4 runs when T079 and T080 are built and T076 has merged. |

At the third sync, 75 of 80 tasks were done. At the second sync, 72 of 78 tasks were done. The ACs with a proof on `main` went from 22 of 28 (round 1) to 27 of 28; AC-F00-2.2 waits for the F02 Full queue and F03 Focus screens (T073, #264). The first run of the quickstart (T069) is recorded at the end of `specs/000-architecture-foundation/quickstart.md` and handed its gaps to round 2.

**What worked.**

- Sync turned `tasks.md` into sub-issues of the epic with `(#N)` references, and later ticked tasks whose issues merged (T015, T016 and T049 were delivered but unticked until it read the closed issues).
- A merged PR with `Closes #N` closed its task; the epic's Execution block (`extensions/github-loop/scripts/bash/gh-epic-execution.sh`) carries the counts, the open tasks and the converge result, so the owner reads status in one place.
- Converge found work a closed issue hid: T051 was closed under the quality-attributes issue while the shared accessibility helper was never built, and the unbuilt part came back as its own sub-issue (#227). A closed task list is not the end; the Converged result is.
- Bugs found by running the product went in as `type:bug` sub-issues of the epic with the failed AC (the PM2 and manual-review test flakes, the Windows gate timeouts, a settings override bug), and each fix named the bug in its PR.

**What broke, and the fix.**

- The extension's id `github` collided with an unrelated catalog extension, so `specify extension update` could replace ours. It is `github-loop` now, with the old command names kept as aliases.
- The `spec-kit task` check (a PR that changes code names a task from a pulled `tasks.md` and that task's issue) rejected PRs that merely mentioned another task. It now judges only the task the PR delivers, and a failure says which task and issue it wants.
- A YAML mistake in the workflow stopped the whole file from loading, so none of its required checks reported and the PR sat blocked for no visible reason. `check:workflows` now parses every workflow.
- Tests that read the host's battery and network state passed in CI and failed on a laptop. The worker's host reading is off in every test (`PRDASH_HOST_ENVIRONMENT=none`), and a guard test keeps it that way.
- Sub-issues attach by the issue's `id`, not its number (`gh api .../sub_issues -F sub_issue_id=<id>`); sync does this, and a hand fix must too.

**Still open for the loop** (tracked by the tasks above and by round 2, not by this page): the checks in `quickstart.md`'s gaps list, and the owner's decision to require `spec-kit task` on `main`.

## Flow of one change

1. **Pick.** Open the *Agent queue* view. Take the highest-priority issue in the current milestone that nobody has claimed and whose area nobody else is changing. First check open PRs: `gh pr list --state open --limit 200 --json number,title,files`.
2. **Claim.** Branch from the latest `origin/main`, make an empty commit (`git commit --allow-empty -m "claim: #N"`), push it, and open a **draft** PR titled `<summary> (#N)` with `Closes #N` in the body. The lowest-numbered open PR for an issue wins; close yours if it lost. Move the card to *In progress*. Push at least daily. A draft with no push for 72 hours may be taken over after a comment.
3. **Read.** Read the issue, its feature's `specs/<NNN-feature>/` (pull the epic first if the folder doesn't exist), the relevant ADRs and the skill for the area (AGENTS.md routes you).
4. **Build.** Work in your own worktree, so parallel sessions never share a checkout. Commit after each step that builds. Keep `spec.md` and `tasks.md` current, and the architecture doc if you changed structure.
5. **Check.** Run `npm run ci` before every commit.
6. **Evidence.** For anything a user can see, run the app against fixture data and attach screenshots or a short recording to the PR. Capture it yourself.
7. **Ready.** Fill in the PR template, mark the PR ready, and move the card to *In review*.
8. **Review.** The owner, or a review agent plus the owner for P0 work, reviews it. Expensive checks (end-to-end, live-API contract tests) run once the `approved-for-ci` label is added.
9. **Merge.** Squash merge with auto-merge once the required checks pass. The card moves to *Done*, and the issue closes through `Closes #N`.
10. **Follow through.** Until merged, keep watching the PR. Rebase only when you have to push anyway, using `--force-with-lease` on your own branch. Never merge `main` into a PR.

## Running agents in parallel

- **One issue per session, one worktree per session.**
- **Split by area.** Two sessions never take issues with the same `area:*` label at once, unless the issues name disjoint files.
- **Shared contracts go first.** Changes to database schema, connector interfaces and settings keys land as their own small PRs before the features that use them.
- **The board is the lock.** The claim (a draft PR, with the card in *In progress*) is the only signal that work is taken.
- **When an agent is unsure,** it comments on the issue with the question and its proposed answer, adds `needs-decision`, and moves to another issue rather than waiting.

## Decisions

The owner decides anything that changes:
- what users see,
- what data leaves the machine,
- what gets posted to GitHub or ADO,
- the scope of a milestone.

Everything else is decided by the spec, the ADRs and the skills. When those don't settle a question, write a short ADR as `Proposed`, link it from the issue, and add `needs-decision`.

## Definition of done

- The issue's acceptance criteria are all checked in the PR.
- Tests cover the change: `skills/prdash-tests/SKILL.md` says where.
- `spec.md` and `tasks.md` are updated, `/speckit-github-sync` has run (every task is a sub-issue, bugs are filed), and ROADMAP.md is updated if a milestone changed.
- Evidence is attached for any user-visible change.
- Both platforms work, or the gap is stated in the spec and shown in the UI.
- `npm run ci` passes. No secrets, real customer data or private paths are in the diff or the screenshots.
