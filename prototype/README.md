# Prototype

[review-queue.html](review-queue.html) is a single-file clickable mock with made-up data. It is the visual reference for the specs in [docs/features/](../docs/features/README.md). Where the two differ, the spec wins.

Open it in any browser; it needs no network access. Things to try:

- **Focus** (the default): the Immediate action required bar (it rotates; hover to pause), the four reason tiles (press `1`–`4`), replying to a mention on a card, and your own PR's needs.
- **Full queue**: views, Group by, quick-select chips, multi-select for bulk actions, `j`/`k`/`n`/`enter`.
- **Review** (press `enter` on a PR): inline comments (hover a line and press `+`), drafts, the review editor with Bigger, conversations and filters.
- **Settings** (gear in the top nav): the scope tree, inherited versus overridden values, Focus and urgency criteria, engines, prompts, credentials per scope, local code and worktrees.
- A new agent PR arrives about 20 seconds after load and is auto-reviewed. Click "Synced" to trigger it now.
