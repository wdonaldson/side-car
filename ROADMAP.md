# Roadmap

The short version. Each milestone is a release and a [GitHub milestone](https://github.com/wdonaldson/side-car/milestones) holding its issues; the [project board](https://github.com/users/wdonaldson/projects/1) shows live status. Each feature is an epic on the board, indexed in [docs/features/](docs/features/README.md); features are built through spec-kit ([flow](docs/development-model.md#from-epic-to-code-spec-kit)).

## Now: M1 Read-only queue

First, **real PRs in the installed app**: credentials reach the sync, the queue reads what was synced, and facts that are not built yet show as unknown. A read-only check against this repository on GitHub and an early trial of `claude -p` review run beside it. Other feature work is paused after a close-out (configurable views, F17; Focus, F03).

M0 Foundations is nearly done: the architecture ([F00, #101](https://github.com/wdonaldson/side-car/issues/101)), the CI gate, the mock platforms and the app shell are in place; its open issues are in the milestone.

## Next

| Milestone | Release | You get |
|---|---|---|
| M1 Read-only queue | v0.1 | Focus and Full queue across GitHub and Azure DevOps, in a layout that fits phone, tablet and desktop. Ranked, with provenance, merge readiness and "Open in GitHub / Azure DevOps". Views as criteria (F17), with the content check. Identity and teams across platforms, team p75, the Activity log. The click-only write path core. Credentials by file path or keychain. Local SQLite. Built against the mock servers and in Storybook. |
| M2 Review in the app | v0.2 | Diff, inline comments, drafts, submit review, one conversation list per PR, "replies waiting on me", "changes since my last review". |
| M4 Bulk and scoped settings | v0.4 | Grouping and bulk actions. Settings and credentials that cascade from Global to source to org or project to repo. More AI engines. |
| Phase 2: agentic review, and team health and pilot | after v0.4 | Agentic review (F09, F10 and Focus's "Raised by auto-review"): `claude -p` reviews in a worktree per PR, editable prompts, ranked findings, auto-review rules. Team health and pilot (F14, F15): queue metrics, Team health, nudges and digest, the pilot measurement kit. Formerly M3 (v0.3) and M5 (v0.5); those milestones are closed and their issues are in the Phase 2 milestone. |

## Later

"Ask the PR" chat, a stack view with merge order, a desktop shell, Teams and Slack digests, and Azure DevOps Server (on-premises) support.
