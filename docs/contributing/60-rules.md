## Rules that aren't negotiable

- The app never posts to GitHub or Azure DevOps without an explicit click.
- Secrets (PATs, keys, license keys) are never stored in the database or logs, or shown in the UI. Store a path or a keychain reference instead.
- Agent reviews never touch the user's own checkout. They run in a separate worktree with read-only tools.
- A feature works on both GitHub and Azure DevOps, or the spec says why not.
- No GPL, LGPL or AGPL code. Don't copy code from projects without a licence.
