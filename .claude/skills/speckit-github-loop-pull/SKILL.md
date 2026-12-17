---
name: speckit-github-loop-pull
description: Pull a feature epic and its sub-issues from GitHub into specs/<NNN-feature>/ and write the spec from them
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: side-car
  source: github-loop:commands/speckit.github-loop.pull.md
  version: 0.1.0
user-invocable: true
disable-model-invocation: false
---

## User Input

```text
$ARGUMENTS
```

The input names the feature's **epic issue** (`#4`, `4`, or its URL). If it is empty, stop and ask which epic to pull; list the board's epics in the current milestone with Status `Ready` to choose from (`gh issue list -l type:epic`).

## Why this command exists

The GitHub project is the **source of truth for scope and outstanding work** (constitution, principle "GitHub holds the scope"). A feature is defined in its epic: problem, user stories, walkthrough visuals and acceptance criteria with IDs. Spec-kit is how the feature is **executed**. This command is the only way a feature enters `specs/`.

## Steps

1. **Fetch.** Run `.specify/extensions/github-loop/scripts/bash/gh-pull.sh <epic>` from the repo root and parse its JSON (`FEATURE_DIR`, `EPIC`, `FEATURE_ID`, `REPO`). It writes `FEATURE_DIR/github/epic.md`, `epic.json`, `issues.json` (the sub-issues) and `pulled-at`. These files are a snapshot; never edit them by hand.
2. **Check it is ready.** Stop and report if the epic or any sub-issue is labelled `needs-decision`, or if the epic has no "Acceptance criteria" section. Ask the owner on the epic instead of guessing.
3. **Write the spec.** Run the `speckit-specify` flow with `SPECIFY_FEATURE_DIRECTORY=FEATURE_DIR` and the epic body as the feature description. While writing `spec.md`:
   - Keep every acceptance criterion **with its ID** (`AC-F03-1.2`) and its Given/When/Then wording. You may add scenarios; never drop or reword one without the owner changing the epic first.
   - Copy the **Visuals** table as is. Images live in `docs/visuals/<Fnn-feature>/` and are linked relative to the spec.
   - Fill **Source** with the epic link and the `pulled-at` time, and **Backlog** with each sub-issue, its milestone and the AC IDs it covers.
   - Requirements (`FR-###`) come from the epic's Behaviour; success criteria (`SC-###`) from its Success measures.
4. **Mark it started.** `.specify/extensions/github-loop/scripts/bash/gh-board-status.sh <epic> "In progress"`. Then write the epic's Execution block with `.specify/extensions/github-loop/scripts/bash/gh-epic-execution.sh <epic>`: spec path, branch (if any), "pulled <date>", and "plan: not yet".
5. **Report**: the spec path, AC count, sub-issue count, anything marked `[NEEDS CLARIFICATION]`, and the next step (`/speckit-clarify` if anything is unclear, else `/speckit-plan`).

## Rules

- Scope changes go to GitHub first. If the spec needs a requirement the epic doesn't have, propose it as a comment on the epic and mark it `[NEEDS CLARIFICATION]` in the spec until the owner edits the epic.
- Re-pulling an epic that changed: re-run the script, diff `github/epic.md` against the previous snapshot (git shows it) and update `spec.md` to match.