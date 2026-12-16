<!-- Title: <summary> (#N). One issue, one topic. -->

Closes #

Task: <!-- T012 from specs/<NNN-feature>/tasks.md, required when the PR changes code in a section; for a bug: Bug: AC-Fnn-x.y -->

## Change

What changed and why, in a few sentences.

## Acceptance criteria

Copy the issue's checklist and tick what this PR meets.

- [ ]

## Spec and docs

- [ ] `specs/<NNN-feature>/spec.md` and `tasks.md` updated, or no behaviour changed
- [ ] `/speckit-github-sync` run: every task is a sub-issue, any bug found is filed
- [ ] No scope change outside the epic (raise it on the epic instead)
- [ ] Architecture or ADR updated, or not needed
- Changes a default: no
  <!-- or: yes - <what>, and where the old behaviour is kept -->

## Validation

What you ran (`npm run ci`, tests added) and the results.

## Evidence (anything a user can see)

Screenshots or a short recording from the running app on fixture data, before and after where it helps. Captured by you. No real names, code, paths or tokens.

## Safety

- [ ] Nothing posts to GitHub or ADO without a user action
- [ ] No secret can reach the database, logs, prompts, exports or the UI
- [ ] Works on GitHub and Azure DevOps, or the gap is stated in the spec and the UI

## Integration status

The `main` commit you last rebased on, conflicts resolved, and the CI state you checked.
