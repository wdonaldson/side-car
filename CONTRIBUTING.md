# Contributing to PR Review Dash

Thanks for helping. This page is for people. Coding agents start at [AGENTS.md](AGENTS.md), which points to the same rules plus area skills.

## Before you start

- Read [docs/vision.md](docs/vision.md) to see what the product is for, and [docs/development-model.md](docs/development-model.md) for how work flows.
- Pick from the [project board](https://github.com/users/wdonaldson/projects/1), in the *Agent queue* or *Prioritized backlog* view. Issues labelled `good first issue` are small and self-contained.
- Check what is already open, drafts included, so two people don't build the same thing.

## Getting it running

There is no code yet. The stack is being decided in [ADR-0001](docs/adr/0001-tech-stack.md), and setup steps will appear here when the M0 scaffold lands. Until then you can:
- try the [interactive walkthrough](docs/learn/README.md) in a browser;
- improve a feature's definition by commenting on its epic ([index](docs/features/README.md)); the GitHub project is the source of truth for scope.

## Sending a change

1. **Claim the issue with a draft PR.** Branch from `main`, make an empty commit `claim: #N`, push it, and open a draft PR titled `<summary> (#N)` whose body includes `Closes #N`. The lowest-numbered open PR for an issue wins. You can also comment `/claim` on the issue to hold it before you have a branch.
2. **One issue, one topic.** Keep unrelated fixes out. Open a new issue for them.
3. **Update the spec in the same PR** if you change behaviour, including the spec's status table.
4. **Run `npm run ci`** before every commit, once the toolchain exists.
5. **Show it.** For anything a user can see, attach screenshots or a short recording made with the fixture data. Never use real company code, names or credentials.
6. **Fill in the PR template**, mark the PR ready, and respond to review. The maintainer adds `approved-for-ci` to run the expensive checks. Merges are squash merges.

Don't push only to catch up with `main`. If you need to push anyway and there's a conflict, rebase onto `main` and push your branch with `--force-with-lease`.

## Rules that aren't negotiable

- The app never posts to GitHub or Azure DevOps without an explicit click.
- Secrets (PATs, keys, license keys) are never stored in the database or logs, or shown in the UI. Store a path or a keychain reference instead.
- Agent reviews never touch the user's own checkout. They run in a separate worktree with read-only tools.
- A feature works on both GitHub and Azure DevOps, or the spec says why not.
- No GPL, LGPL or AGPL code. Don't copy code from projects without a licence.

## Labels

| Label | Meaning |
|---|---|
| `type:epic`, `type:feature`, `type:task`, `type:bug` | What kind of work it is |
| `area:*` | Which part of the system: connectors, queue, focus, review, conversations, agent, settings, credentials, storage, health, ui, infra, docs |
| `agent-ready` | Spec link, acceptance criteria, scope, test plan and evidence are all there. Pick it up if it isn't also `blocked`. |
| `needs-decision` | The owner must decide something first |
| `needs-triage` | New and not yet sorted |
| `in progress` | Claimed (set by the claim bot once it exists) |
| `good first issue`, `help wanted` | Good places to start |
| `approved-for-ci` | The maintainer approved running the expensive checks |
| `blocked` | Waiting on another issue, named in the body |

Priority, size and status are fields on the project board, not labels.

## Reporting a bug or asking for a feature

Use the issue templates. Bugs need steps, what you expected, what happened, which platform (GitHub, Azure DevOps Services or Server), and the app version.
