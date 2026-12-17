---
name: prdash-contributing
description: Use when picking an issue in side-car, claiming it, opening or updating a pull request, responding to review, dealing with CI, or attaching evidence.
---

# Contributing a change

Read [docs/development-model.md](../../docs/development-model.md) once; this skill is the checklist.

## Pick

1. Open the board's *Agent queue* view (Status `Ready`, label `agent-ready`, current milestone). Or run:
   `gh issue list -R wdonaldson/side-car --label agent-ready --search 'no:assignee -label:blocked -label:"in progress" -label:needs-decision sort:created-asc' --limit 100`
2. Check open PRs, drafts included, for the same issue and for overlapping files:
   `gh pr list -R wdonaldson/side-car --state open --limit 200 --json number,title,headRefName,files`
3. Skip an issue if another open PR touches the same `area:*` and the same files. Double-check that every `Blocked by #N` in its body is closed.

## Claim

```sh
git fetch origin && git worktree add ../prdash-N -b issue-N origin/main
cd ../prdash-N && git commit --allow-empty -m "claim: #N" && git push -u origin issue-N
gh pr create --draft --title "<summary> (#N)" --body "Closes #N"
```
The lowest-numbered open PR for an issue wins. If yours lost, close it with a link to the winner. Move the board card to *In progress*.

## Build

- Read the issue, the spec section it links, the ADRs it names, and the area skill.
- Build from a task: the PR body names the task id (`T012`) from `specs/<NNN>-*/tasks.md` and its issue. If the feature has no `specs/` folder yet, pull it first with `/speckit-github-pull`. `pr-checks.yml` fails a PR that changes section code without one (`scripts/check-speckit.ts`); only the task you deliver is judged, another task's id in the text is a mention; a bug fix says `Bug: AC-Fnn-x.y` instead.
- Commit after each step that builds; run `npm run ci` before every commit.
- Update the spec (status table and any behaviour you changed) in the same PR.
- Keep to the issue. Open a new issue for anything else you find, with the `needs-triage` label.

## Evidence

For anything a user can see, run the app on fixture data and capture screenshots or a short recording, before and after where it helps. Use only fixture data: no real company names, code, paths or tokens. Attach the media to the PR; don't commit it.

## Hand off

Before you open a PR or mark one ready, run `git fetch origin && git merge origin/main`, resolve any conflicts, run `npm run ci`, then push and open it; for a stacked PR, merge `main` into the bottom of the stack and carry it up (owner rule; it does not mean pushing only to catch up).

Fill in every PR template section, tick the acceptance criteria you met, mark the PR ready, and move the card to *In review*. Keep watching until it merges. Report the state you checked, not the state you expect. Don't push only to catch up with `main`; when you must push and there's a conflict, rebase and use `--force-with-lease` on your own branch.

## When you're stuck

If the spec, the ADRs and AGENTS.md don't settle a question: comment on the issue with the question and your proposed answer, add `needs-decision`, and pick another issue.
