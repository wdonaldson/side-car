# Roadmap

The short version. Each milestone is a release and a [GitHub milestone](https://github.com/wdonaldson/pr-review-dash/milestones) holding its issues; the [project board](https://github.com/users/wdonaldson/projects/1) shows live status. Each feature is an epic on the board, indexed in [docs/features/](docs/features/README.md); features are built through spec-kit ([flow](docs/development-model.md#from-epic-to-code-spec-kit)).

## Now: M0 Foundations

First the **architecture foundation** ([F00, #101](https://github.com/wdonaldson/pr-review-dash/issues/101)): the stack ([ADR-0001](docs/adr/0001-tech-stack.md)), module boundaries, versioned extension points for connectors, engines, rules and signals, the event pipeline, the API and its click-only write path, the schema, the threat model and CI fitness checks. Then scaffold the repo, add the `npm run ci` gate, the claim and triage bots, and a realistic fixture data set. When M0 is done, several coding agents can build in parallel safely.

## Next

| Milestone | Release | You get |
|---|---|---|
| M1 Read-only queue | v0.1 | Focus and Full queue across GitHub and Azure DevOps, on phone, tablet and desktop. Ranked, with provenance, merge readiness and "Open in GitHub / Azure DevOps". Views as criteria (F17), with the content check. Identity and teams across platforms, team p75, the Activity log. The click-only write path core. Credentials by file path or keychain. Local SQLite. Built against the mock servers and in Storybook. |
| M2 Review in the app | v0.2 | Diff, inline comments, drafts, submit review, one conversation list per PR, "replies waiting on me", "changes since my last review". |
| M3 Agentic review | v0.3 | `claude -p` reviews in a worktree per PR. Editable prompts, ranked findings, auto-review rules, and "Raised by auto-review" in Focus. |
| M4 Bulk and scoped settings | v0.4 | Grouping and bulk actions. Settings and credentials that cascade from Global to source to org or project to repo. More AI engines. |
| M5 Team health and pilot | v0.5 | Queue metrics, Team health, nudges and digest, and the pilot measurement kit. |

## Later

"Ask the PR" chat, a stack view with merge order, a desktop shell, Teams and Slack digests, and Azure DevOps Server (on-premises) support.
