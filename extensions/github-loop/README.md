# GitHub Project loop (spec-kit extension)

The GitHub project is the source of truth for **scope and outstanding work**. Spec-kit is how a feature is **built**. This extension joins the two:

| Command | When | What it does |
|---|---|---|
| `/speckit-github-pull <epic>` | Starting a feature | Snapshots the epic and its sub-issues into `specs/<NNN-feature>/github/`, writes `spec.md` from them (AC IDs, visuals, backlog), and sets the epic In progress |
| `/speckit-github-sync` | After tasks, implement and converge (hooks), or by hand | Every task becomes a sub-issue; bugs become `type:bug` issues; board Status and the epic's Execution block are updated; scope drift is raised on the epic |

Scripts in `scripts/bash/`: `gh-pull.sh`, `gh-board-status.sh`, `gh-epic-execution.sh`. They need `gh` with the `project` scope.

Install (already installed in this repo): `specify extension add --dev extensions/github-loop`. The id is `github-loop`, not `github`, because the spec-kit catalog has an unrelated `github` extension and `specify extension update` would replace ours with it (#218). `/speckit-github-pull` and `/speckit-github-sync` stay as aliases of `/speckit-github-loop-pull` and `/speckit-github-loop-sync`.
