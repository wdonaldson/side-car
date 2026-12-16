# Architecture

Status: **proposed**. It depends on [ADR-0001](adr/0001-tech-stack.md), which is still pending. Names below assume the recommended stack (TypeScript on Node.js, React); the structure holds for any stack.

## Shape

One local process, `prdash`, started by the user. It serves the web UI and a JSON + WebSocket API on `127.0.0.1`, and does all the work: sync, storage, git, and running agents. The browser is only a view.

```
 Browser (React SPA)  ──HTTP/WS, loopback + token──►  prdash service (Node.js)
                                                        │
        ┌──────────────┬──────────────┬────────────────┼──────────────┬───────────────┐
        ▼              ▼              ▼                ▼              ▼               ▼
   connectors      sync/scheduler   store            git service    agent runner    settings
   github, ado     poll, diff,      SQLite           clone scan,    engines,        scope
   (API clients)   events           (one file)       worktrees      prompts,        cascade,
        │                                                │          findings        credentials
        ▼                                                ▼              │               │
  GitHub / ADO APIs                           local clones +         claude -p /    OS keychain,
                                               worktree root         other engines  PAT/SSH files
```

## Modules

| Module | Responsibility | Spec |
|---|---|---|
| `server/http` | Loopback HTTP and WebSocket server. Per-launch token, Host and Origin checks, static UI. | [F13](https://github.com/wdonaldson/pr-review-dash/issues/14), [ADR-0002](adr/0002-local-first-sqlite.md) |
| `server/connectors/github` | GraphQL and REST clients: PR search, reviews, threads, checks, CODEOWNERS, mentions, merge. | [F01](https://github.com/wdonaldson/pr-review-dash/issues/2) |
| `server/connectors/ado` | REST 7.x clients: projects, repos, PRs, iterations, threads, policies, votes, auto-complete. | [F01](https://github.com/wdonaldson/pr-review-dash/issues/2) |
| `server/connectors/contract` | The platform-neutral model (`PullRequest`, `Thread`, `Check`, `Reviewer`, `Iteration`) and contract tests both connectors must pass. | [F01](https://github.com/wdonaldson/pr-review-dash/issues/2) |
| `server/sync` | Polling, incremental updates, rate-limit budgets, change events (new PR, new push, new comment, mention). | [F01](https://github.com/wdonaldson/pr-review-dash/issues/2) |
| `server/store` | SQLite access, migrations, repositories per entity. The only module that touches the database. | [F13](https://github.com/wdonaldson/pr-review-dash/issues/14) |
| `server/ranking` | Score and "why ranked here", views, Focus reasons. Pure functions, no I/O. | [F02](https://github.com/wdonaldson/pr-review-dash/issues/3), [F03](https://github.com/wdonaldson/pr-review-dash/issues/4) |
| `server/review` | Diff assembly, "since my last review", drafts, submit review, thread actions. | [F06](https://github.com/wdonaldson/pr-review-dash/issues/7), [F07](https://github.com/wdonaldson/pr-review-dash/issues/8) |
| `server/git` | Clone discovery by remote, fetching PR refs, detached worktrees, cleanup, disk cap, open in editor or terminal. | [F09](https://github.com/wdonaldson/pr-review-dash/issues/10) |
| `server/agent` | Engines (`claude -p` first), prompt rendering, JSON findings parsing, cost, queue and limits, auto-review rules. | [F09](https://github.com/wdonaldson/pr-review-dash/issues/10), [F10](https://github.com/wdonaldson/pr-review-dash/issues/11) |
| `server/settings` | The scope tree, the resolver (`get(key, scope)`), overrides, validation. | [F11](https://github.com/wdonaldson/pr-review-dash/issues/12) |
| `server/credentials` | Credential references (PAT file, keychain entry, CLI login, SSH key path, ssh-agent), testing and expiry. Never returns a secret to the UI. | [F12](https://github.com/wdonaldson/pr-review-dash/issues/13) |
| `server/metrics` | Event store and queue metrics for Team health. | [F14](https://github.com/wdonaldson/pr-review-dash/issues/15) |
| `web/` | The React app: Focus, Full queue, Review, Team health, Settings. | [F02](https://github.com/wdonaldson/pr-review-dash/issues/3)–[F14](https://github.com/wdonaldson/pr-review-dash/issues/15) |
| `shared/` | Types shared by server and web, generated from the connector contract and API schema. | |

## Data flow

1. **Sync.** The scheduler polls each source with the credential resolved for that scope. Connectors map platform data to the neutral model; the store upserts it and records change events.
2. **Rank.** The ranking module recomputes scores and Focus reasons for changed PRs, and the server pushes updates to the UI over the WebSocket.
3. **Auto-review.** Change events go through the auto-review rules ([F10](https://github.com/wdonaldson/pr-review-dash/issues/11)). A match queues a run. The git service makes a worktree, the agent runner runs the engine there, findings are stored, and the PR is marked *raised* if it crosses the threshold for its scope.
4. **Act.** User actions (reply, approve, post a finding, merge) go to the platform through the connector. The store is updated from the platform's response, never optimistically for anything that posts.

## Security model

| Threat | Control |
|---|---|
| Other websites calling the local API (CSRF, DNS rebinding) | Bind to `127.0.0.1` only. A random per-launch token, passed in the URL fragment and then in a header. Reject unexpected `Host` and `Origin`. No CORS. |
| Secrets leaking through the database, logs or UI | Credentials stored by reference only (file path, keychain item, CLI login). Read at the moment of use, never cached in the database, redacted in logs. `check:secrets` scans the repo and test snapshots. |
| PR content steering the agent (prompt injection) | Agent tools are read-only (`Read`, `Grep`, `Glob`, `git diff/log/show`), with no network and no write tools. Findings are data and never trigger actions. The prompt marks PR text as untrusted. Posting always needs a click. |
| Agent touching the user's work | Runs only inside `<worktreeRoot>/<repo>/pr-<n>`, detached, with the process `cwd` locked there. Path checks refuse anything outside the worktree root. |
| PAT files with loose permissions | Warn when a credential file is readable by group or others. |
| Runaway cost or load | Concurrency, hourly and daily caps, spend cap, skip-over-size, pause on battery ([F09](https://github.com/wdonaldson/pr-review-dash/issues/10)). |

## Platform differences the model hides

| Concept | GitHub | Azure DevOps |
|---|---|---|
| Container | org → repo | org → project → repo |
| PR head for review | `refs/pull/<n>/head` | `refs/pull/<id>/merge` (or the source branch) |
| Changes since my last review | stored last-reviewed head SHA + `git range-diff` | iterations API |
| Code ownership | `CODEOWNERS` file | branch policy: required reviewers by path |
| Vote | approve / request changes / comment | approve, approve with suggestions, wait for author, reject |
| Merge when ready | auto-merge | auto-complete |
| Work item link | issues, `#123` | work items, `AB#123` |

Where a concept has no equivalent on one platform, the neutral model keeps it optional and the UI says so.

## Repository layout (after the M0 scaffold)

```
AGENTS.md  CLAUDE.md  CONTRIBUTING.md  ROADMAP.md  README.md
docs/      vision, architecture, development model, features/, adr/, research/, practices/
skills/    agent skills, one folder per area
docs/learn/ the interactive walkthrough (clickable mock with sample data)
server/    the prdash service (modules above)
web/       the React UI
shared/    shared types
fixtures/  seeded GitHub and ADO data for development, tests and screenshots
scripts/   checks (docs, skills, secrets), claim and triage bot logic
.github/   issue and PR templates, workflows
```
