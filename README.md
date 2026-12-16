# PR Review Dash

**Review pull requests from GitHub and Azure DevOps faster than the native UIs.**

Teams now get more PRs than they can read, and a growing share are written by coding agents. Research behind this project found that review time is lost **waiting in the queue**, not reading the diff ([evaluation](docs/research/pr-review-tooling-evaluation.md)). No open-source tool covers both GitHub and Azure DevOps with a fast queue, so this project builds one.

PR Review Dash is a local-first app. It runs on your machine, keeps its data in one SQLite file, and gives you:

- **Focus**: only the PRs that need you. That means PRs where your review was requested, PRs your auto-review flagged, PRs touching paths you own (GitHub CODEOWNERS, Azure DevOps required reviewers), PRs where someone mentioned you, and your own PRs that need action. A **Critical** section (immediate action required) comes first; everything else sits under five reason blocks that filter the list.
- **Full queue**: every PR across every GitHub org and Azure DevOps project, ranked, with a "why it's ranked here" breakdown, grouping and bulk actions.
- **Review in the app**: the diff, inline comments, drafts, conversations and the submit-review step all happen in the app, with "changes since my last review" that still works after a force-push.
- **Agentic pre-review on your machine**: `claude -p` (or another engine) reviews each PR in its own git worktree against your local clone, so it can read the whole codebase without touching your checkout. Findings stay in the app until you choose to post them.
- **Settings that cascade**: Global, then source, then org or project, then repo, with overrides at every level, including credentials (PAT files, SSH keys).

## What this tool is, and what it is not

PR Review Dash is a **helper tool**. Your repositories and the platforms that host them, GitHub and Azure DevOps, are the **systems of record**. Every pull request, review, vote, comment, policy and merge lives there and stays there.

The app does not replace them. It is a harness for the load that comes from working across many systems, organisations, projects and repositories at once. It brings everything into one queue, ranks it, helps you review it, and sends your actions back to the platform. Things to know:

- **The platform decides.** Branch policies, required reviewers, checks and permissions are enforced by GitHub and Azure DevOps, not by this app. If the two ever disagree, the platform is right.
- **Your actions happen on the platform.** An approval, comment or merge made here is posted to GitHub or Azure DevOps under your own account, only when you click. You can always open the PR there and carry on.
- **Local data is a working copy.** The SQLite file holds a cache of PRs plus your own notes, review progress, history and AI findings. Deleting it loses those notes and that history, but no pull request or review.
- **Nothing changes for your team.** Colleagues who don't use the app see normal reviews and comments on the platform.

The same statement is in the app under **About**.

Gaps we ship with on purpose are listed in [known issues](docs/known-issues.md).

## Foundations

Two rules shape every feature. Anything that weakens them is a bug, not a trade-off.

### 1. An approval means a person read the change

Faster review must never mean approving code nobody read.
- **Approve unlocks only after every changed file has been viewed**, at every risk tier. Focus cards have no Approve button.
- **Bulk approve is narrow**: human-authored, low risk, every file viewed, no new install scripts, dependencies or CI changes, at most 5 at once. Agent-authored PRs are approved one at a time.
- **Every public action says what it does first**: a vote, merge, nudge, reviewer change or posted AI finding shows who will see it and whether it can be undone.
- An approval is tied to the commit you read. A new push means a new look.

### 2. AI is advisory

The AI can point you at something. It can never make a PR look safer.
- **No "AI clean" label.** Every PR shows its AI state honestly: findings, no findings, not run, or skipped (with the reason, such as a spend cap).
- AI findings can raise a PR's priority; they never lower its risk tier or the bar for approval.
- Each finding is labelled "AI suggestion, may be wrong", shows how often this model's findings in this repo were acted on, and takes private feedback (useful, wrong, noise) so you can compare models and prompts.
- Nothing the AI writes is posted without your click ([ADR-0004](docs/adr/0004-never-auto-post.md)).

## Getting started

New to reviewing pull requests, or to this app? Start with the **[onboarding guide](docs/onboarding.md)**. It walks through what a review is for, what Approve, Request changes and Comment mean, and each screen of the app, with screenshots.

Short version:
1. **Focus** is your list. Start with **Critical**, then work through **Other**, using the five blocks to filter. "Why is this here?" on each card says why it is yours.
2. **Open a PR and read it.** Mark each file viewed (`v`). Comment on lines, then submit one review.
3. **Not yours?** Use "Not me" to hand it on, decline it or ask for help, instead of letting it sit.
4. **Treat AI findings as suggestions.** Check them in the code before you post or act on them.

## Status

Planning and prototype. Nothing is installable yet. See [ROADMAP.md](ROADMAP.md) and the [project board](https://github.com/users/wdonaldson/projects/1).

- Interactive walkthrough: [docs/learn/](docs/learn/README.md). A clickable version of the app with sample data, for learning the workflow and for reviewing the design. Download `review-queue.html` and open it in a browser.
- Features: one epic each on the [project board](https://github.com/users/wdonaldson/projects/1), indexed in [docs/features/](docs/features/README.md), with walkthrough visuals and acceptance criteria
- How features are built: [spec-kit](https://github.com/github/spec-kit) against [the constitution](.specify/memory/constitution.md) ([flow](docs/development-model.md#from-epic-to-code-spec-kit))
- Architecture: [docs/architecture.md](docs/architecture.md)
- Decisions: [docs/adr/](docs/adr/README.md)
- How we build it (with humans and coding agents): [docs/development-model.md](docs/development-model.md)

## Contributing

Humans: [CONTRIBUTING.md](CONTRIBUTING.md). Coding agents: [AGENTS.md](AGENTS.md).

## Licence

MIT. See [LICENSE](LICENSE).
