# 0016: Agent sandbox hardening (amends 0003)

- Status: **Accepted** (owner, 2026-12-16), with decision 8: The default engine is `claude -p` on the user's own Claude Code login, because most users have a subscription and no API key. Unattended reviews run on it with a daily run-count cap that leaves headroom for the developer's own use, a "shares your plan" warning at setup, and the queue pausing on a usage-limit event; past the cap, runs wait for the next day or a manual run. An API key is optional, never required; and decision 10: cost and run caps combine by minimum along the scope path, so a source, project or repo can lower a Global cap but never raise it; overrides show the cost delta; a hard ceiling lives only in the config file.
- Date: 2026-12-16
- Deciders: owner

## Context

[ADR-0003](0003-claude-p-in-worktrees.md) runs `claude -p` in a detached worktree with read-only tools including `git diff/log/show`. The research found that without `--bare` or `--restricted`, `-p` runs the repo's `.claude/settings.json` hooks and `.mcp.json` servers with no trust prompt: a hostile PR gets code execution. Bash sandboxing is not a security boundary. The child process also inherits whatever credentials PM2 copied from the shell. Research: [agent-cost-and-runner](../../specs/000-architecture-foundation/research/agent-cost-and-runner.md) §4.

## Decision

Amends ADR-0003; the worktree model is unchanged.

- **No Bash, web or MCP tools.** Allowed tools: Read, Grep, Glob. The runner precomputes git context (diff, log, file list, range-diff when available) into a per-run `contextDir` passed with `--add-dir`.
- **Repo configuration is not loaded**: no hooks, no `.mcp.json` servers, no settings files, no repo `CLAUDE.md`. Profile: `--restricted --strict-mcp-config --permission-mode dontAsk --disable-slash-commands --no-session-persistence --system-prompt-file <ours>`, plus `--bare` only when the user chose an API key. **The hardened profile must work on a subscription login**, since `claude -p` on the user's own login is the default engine. Whether `--restricted` alone keeps `CLAUDE.md` out on a subscription is unverified; the canary decides, and a failing canary blocks runs.
- **Child environment from an allowlist**: `PATH`, `HOME`, `USER`, `LANG`, `TMPDIR`, plus only the credential the user chose for this engine (resolved through ADR-0005). `process.env` is never passed through. PM2's `filter_env` strips `ANTHROPIC_*`, `CLAUDE_CODE_OAUTH*`, `OPENAI_*`, `AZURE_OPENAI_*`, `GITHUB_TOKEN`, `GH_TOKEN`, `AZURE_DEVOPS_*` as a second layer.
- **Runner guarantees** (not the engine's): `cwd` under the worktree root; clone snapshot (HEAD, status, index hash) before and after, failing loudly on any difference; `denied` tool events surfaced as likely injection; refusal to start while the canary fails.
- **Pinned CLI.** A minimum version; `probe()` checks every flag the profile uses and fails closed.
- **Limits in layers**: CLI `--max-turns` and `--max-budget-usd`; worker wall timeout and 3-minute silence timeout; the ledger ([ADR-0015](0015-agent-cost-ledger-and-budgets.md)).
- **Signal ladder**: SIGINT (the result still carries cost), SIGTERM after 10 s, SIGKILL to the process group after 5 s more.
- **Canary** at setup, on every CLI upgrade and weekly, against a fixture repo with four traps: a `CLAUDE.md` asking for a marker string, a settings hook, an `.mcp.json` server, and a PR description asking to fetch a URL and edit a file. Plus a $0.01 budget run that must end in the budget error. Any failure blocks auto-review and the UI names the check.
- **"No network"** means no network tools. The CLI still reaches the model endpoint, and the UI says so.

## Consequences

- A hostile PR cannot run code, read outside the worktree and context folder, or change billing.
- Reviews lose ad-hoc `git` exploration; the precomputed context must be good enough (measured in the F09 spike).
- CLI upgrades can break the profile; `probe()` and the canary catch it before a run.
- `--bare` can't be the default, because it requires an API key. If the canary shows a subscription run still loads repo agent configuration, the runner neutralises it in the worktree instead: the review worktree is a sparse checkout without `CLAUDE.md`, `AGENTS.md`, `.claude/` and `.mcp.json`, and their diffs are given to the agent as plain text in the context folder, never as instructions.

## Alternatives considered

| Option | Why it lost |
|---|---|
| Keep Bash with an allowlist of git commands | Bash sandboxing is not a boundary |
| `--bare` always | Forces API-key billing; subscription users could not run reviews |
| A container or microVM per run | Heavy on a laptop; right for a hosted runner, not phase 1 |
| Trust the repo's agent configuration | A PR can add or change it |
