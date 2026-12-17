---
name: speckit-github-loop-sync
description: 'Close the loop to GitHub: every task is a sub-issue, finished tasks close through PRs, bugs are GitHub issues, and the epic and board show where execution stands'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: side-car
  source: github-loop:commands/speckit.github-loop.sync.md
  version: 0.1.0
user-invocable: true
disable-model-invocation: false
---

## User Input

```text
$ARGUMENTS
```

Runs after `/speckit-tasks`, `/speckit-implement` and `/speckit-converge` (hooks), or by hand. Work on the current feature (`.specify/feature.json`), or the `specs/` folder named in the input.

## Principle

GitHub holds the scope and the outstanding work; spec-kit holds how it is built. **Nothing outstanding may live only in `tasks.md`.** Every task, bug and follow-up is a GitHub issue under the feature's epic, and its state in GitHub is the truth.

## Steps

1. **Load** `FEATURE_DIR/github/epic.json` (epic number), `FEATURE_DIR/github/issues.json`, `tasks.md` and, if present, the latest converge report.
2. **Tasks → issues.** Every task line in `tasks.md` must end with an issue reference `(#N)`.
   - If an existing sub-issue already covers the task (same AC IDs or same slice), add its number.
   - Otherwise create one: `gh issue create` with title `<imperative summary>`, labels `type:task` and the epic's `area:*`, the epic's milestone, and a body with `Spec:` (link to `spec.md` and the AC IDs), acceptance criteria, test plan and `Part of #<epic>`. Then attach it: `gh api repos/{repo}/issues/<epic>/sub_issues -f sub_issue_id=<issue id>`. Write `(#N)` back into `tasks.md`.
   - Tasks grouped as one PR may share an issue. Never create duplicates; check open sub-issues by title first.
3. **Finished tasks close in GitHub, through PRs.** A task is done when the PR that says `Closes #N` is merged. Do not close issues by hand. If a task is checked in `tasks.md` but its issue is still open, report the mismatch (missing `Closes #N`, PR not merged) instead of closing it.
4. **Bugs go to GitHub.** Any defect found while implementing or converging (a failed AC, a regression, a gap that is a bug rather than unbuilt scope) becomes an issue with `type:bug`, the area label, steps to reproduce, the failed AC ID and `Part of #<epic>`, attached as a sub-issue. Remaining **unbuilt** scope from converge becomes `type:task` sub-issues as in step 2.
5. **Board.** Set Status with `.specify/extensions/github-loop/scripts/bash/gh-board-status.sh`: the epic `In progress` while any sub-issue is open; a sub-issue with an open draft PR `In progress`, with a PR ready for review `In review`. Closed issues are `Done` (the board's own workflow does this).
6. **Epic Execution block.** Run `.specify/extensions/github-loop/scripts/bash/gh-epic-execution.sh <epic>` with:
   - spec, plan and tasks paths (links on `main`, or on the branch);
   - tasks: total, done (closed issues), open, and bugs open;
   - converge: last result and date (`Converged`, or what remains);
   - scope drift: any spec requirement or AC that is not in the epic, listed for the owner.
7. **Scope drift.** If the spec and the epic disagree, do not change the epic's scope yourself. Comment on the epic with the difference and add `needs-decision`.
8. **Report** what was created, linked, filed and updated, and any mismatch the owner must resolve.

## When the feature is finished

All sub-issues closed and converge reports `Converged`: set the spec's Status to `Shipped (vX.Y)`, update the Execution block, and comment on the epic asking the owner to close it. The owner closes epics.