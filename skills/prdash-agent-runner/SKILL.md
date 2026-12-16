---
name: prdash-agent-runner
description: Use when working on agentic review in pr-review-dash - local clone discovery, git worktrees, the claude -p engine or other engines, prompt presets and variables, JSON findings, auto-review rules, limits and cost.
---

# Agent runner and worktrees

Read [ADR-0003](../../docs/adr/0003-claude-p-in-worktrees.md), and [F09](https://github.com/wdonaldson/pr-review-dash/issues/10) and [F10](https://github.com/wdonaldson/pr-review-dash/issues/11).

- **Never touch the user's checkout.** The only git commands against the clone are `fetch` of the PR ref, `worktree add --detach` into the worktree root, and `worktree remove`/`prune`. Resolve every path, and refuse anything outside `settings.get('wtRoot')`. A test asserts the clone's branch, index and status are unchanged after a run.
- **Engine interface:** `run({worktree, promptFile, model, limits}) → {json, costUsd, durationMs, raw}`. `claude -p` is the reference:
  ```
  cat prompt.md | claude -p --model <m> --output-format json \
    --allowedTools "Read,Grep,Glob,Bash(git diff:*),Bash(git log:*),Bash(git show:*)" --max-turns <n>
  ```
  No write tools, no web tools, no MCP servers. Set the working directory to the worktree, and use a timeout.
- **Engine, model, tiers, preset, raise threshold and setup command** come from `settings.get(key, repoScope)`. Never use globals.
- **Prompts:** presets live in the library, and variables are filled in from the neutral model. Put PR text (title, description, comments) in a clearly delimited untrusted section.
- **Output:** validate against the findings JSON schema. Retry once with the validation error; then store the run as failed, with the raw output kept for the test-review panel. Never guess at findings.
- **Limits:** concurrency, per hour and per day, spend cap, skip over size, pause on battery. Queue the run, don't drop it, and show "Queued" with the reason.
- **Raised** is computed from the scope's `raiseOn`. Findings are suggestions until a user clicks Post ([ADR-0004](../../docs/adr/0004-never-auto-post.md)).
- **Open in VS Code / Terminal** runs `code <path>` or the OS terminal from the local service, after checking the path is a known clone or worktree.
