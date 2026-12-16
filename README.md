# PR Review Dash

**Review pull requests from GitHub and Azure DevOps faster than the native UIs.**

Teams now get more PRs than they can read, and a growing share are written by coding agents. Research behind this project found that review time is lost **waiting in the queue**, not reading the diff ([evaluation](docs/research/pr-review-tooling-evaluation.md)). No open-source tool covers both GitHub and Azure DevOps with a fast queue, so this project builds one.

PR Review Dash is a local-first app. It runs on your machine, keeps its data in one SQLite file, and gives you:

- **Focus**: only the PRs that need you. That means PRs your auto-review flagged, PRs touching paths you own (GitHub CODEOWNERS, Azure DevOps required reviewers), PRs where someone mentioned you, and your own PRs that need action.
- **Full queue**: every PR across every GitHub org and Azure DevOps project, ranked, with a "why it's ranked here" breakdown, grouping and bulk actions.
- **Review in the app**: the diff, inline comments, drafts, conversations and the submit-review step all happen in the app, with "changes since my last review" that still works after a force-push.
- **Agentic pre-review on your machine**: `claude -p` (or another engine) reviews each PR in its own git worktree against your local clone, so it can read the whole codebase without touching your checkout. Findings stay in the app until you choose to post them.
- **Settings that cascade**: Global, then source, then org or project, then repo, with overrides at every level, including credentials (PAT files, SSH keys).

## Status

Planning and prototype. Nothing is installable yet. See [ROADMAP.md](ROADMAP.md) and the [project board](https://github.com/users/wdonaldson/projects/1).

- Clickable prototype: [prototype/review-queue.html](prototype/review-queue.html). Download it and open it in a browser; it uses made-up data.
- Feature specs: [docs/features/](docs/features/README.md)
- Architecture: [docs/architecture.md](docs/architecture.md)
- Decisions: [docs/adr/](docs/adr/README.md)
- How we build it (with humans and coding agents): [docs/development-model.md](docs/development-model.md)

## Contributing

Humans: [CONTRIBUTING.md](CONTRIBUTING.md). Coding agents: [AGENTS.md](AGENTS.md).

## Licence

MIT. See [LICENSE](LICENSE).
