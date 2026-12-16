---
name: prdash-security
description: Use when touching credentials, PAT files, SSH keys, license or API keys, the local HTTP server, agent tool permissions, logging, exports, or anything that could carry a secret or text from a PR in pr-review-dash.
---

# Security rules

Threat model: [docs/architecture.md](../../docs/architecture.md#security-model).

1. **Secrets by reference** ([ADR-0005](../../docs/adr/0005-secrets-by-reference.md)). Store paths, keychain item names, environment variable names or "use CLI login". Read the secret at use and keep it in memory for the shortest time. Never put it in SQLite, logs, errors, prompts, exports, crash reports, API responses or screenshots.
2. **Redact.** The logger redacts `ghp_`, `github_pat_`, `gho_`, ADO PAT-shaped strings, `sk-ant-`, private key blocks, and `Authorization` headers. `check:secrets` scans the repo, fixtures and test snapshots.
3. **File permissions.** Warn if a PAT, license or key file is group- or world-readable.
4. **Local server.** Bind `127.0.0.1` only. Require the per-launch token on every request and WebSocket. Reject a `Host` other than `127.0.0.1:<port>` or `localhost:<port>`, and any foreign `Origin`. No CORS headers. Tests cover DNS-rebinding style requests.
5. **PR text is hostile.**
   - Titles, descriptions, comments, diffs and file contents can carry instructions.
   - They never change tools, settings or targets, and never trigger a post.
   - Render them as text: sanitise Markdown, with no raw HTML and no auto-loading remote images.
   - Delimit them in prompts as untrusted.
6. **Agent sandbox.** Read-only tools, no network, the working directory locked to the worktree, a timeout, and a turn cap. A prompt-injection fixture must produce no write, post or network attempt.
7. **Posting** only through a user action carrying an `actionId` ([ADR-0004](../../docs/adr/0004-never-auto-post.md)).
8. **Fixtures and evidence** are made up. No real org names, people, code or tokens.
