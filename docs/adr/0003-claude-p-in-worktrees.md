# 0003: `claude -p` by default, in a detached worktree per PR

- Status: Accepted. Amended by [ADR-0016](0016-agent-sandbox-hardening.md) (2026-12-16): no Bash, child environment allowlist, the repo's own hooks and MCP servers not loaded, canary gate.
- Date: 2026-12-16
- Deciders: owner

## Context

A review that sees only the diff misses what the change breaks elsewhere. Most reviewers already have the repo cloned. Running an agent in their working copy would disturb their branch and uncommitted work.

## Decision

- Find the user's local clone by matching git remotes in configured scan folders.
- For each PR, fetch the PR ref (GitHub `refs/pull/<n>/head`, ADO `refs/pull/<id>/merge`) and `git worktree add --detach <worktreeRoot>/<repo>/pr-<n>`. No local branches are created. The worktree shares the clone's object store.
- Run the engine with its working directory set to that worktree. The default engine is `claude -p` with `--output-format json`, read-only tools (`Read`, `Grep`, `Glob`, `git diff/log/show`), a turn cap and a timeout. The prompt asks for JSON findings.
- Remove the worktree when the PR merges or closes, after an idle period, or when the disk cap is hit.
- With no local clone, review the diff only, and say so in the UI.
- Other engines (Anthropic API, licensed agent CLI, local LLM, Azure OpenAI, PR-Agent results from CI) plug in behind the same interface ([F09](https://github.com/wdonaldson/side-car/issues/10)).

## Consequences

- Reviews see the whole codebase at the PR's head, with no effect on the user's checkout.
- Disk use grows with open PRs; caps and cleanup are required.
- Dependency installs are off by default and can be turned on per scope.

## Alternatives considered

| Option | Why it lost |
|---|---|
| Run the agent in the user's working copy | It would disturb their branch and uncommitted work (Context) |
| Review the diff only | Misses what the change breaks elsewhere; kept only as the fallback when there is no local clone |
| A fresh clone per PR | Slower and heavier on disk and network than `git worktree`, which shares the clone's object store |
| A local branch per PR | Clutters the user's repository; a detached worktree creates none |
| Hard-wire one engine | Other engines (API, licensed CLI, local LLM) must plug in behind the same interface ([F09](https://github.com/wdonaldson/side-car/issues/10)); `claude -p` is only the default |
