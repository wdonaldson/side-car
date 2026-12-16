# Architecture decision records

One file per decision. A decision is `Proposed` until the owner accepts it, then `Accepted`. To reverse an accepted decision, write a new ADR that supersedes it, and change only the old one's status line.

| ADR | Decision | Status |
|---|---|---|
| [0001](0001-tech-stack.md) | Tech stack: TypeScript on Node.js with a React UI | Proposed (needs decision) |
| [0002](0002-local-first-sqlite.md) | Local-first: one loopback service and one SQLite file per user | Accepted |
| [0003](0003-claude-p-in-worktrees.md) | Agentic review runs `claude -p` by default, in a detached worktree per PR | Accepted |
| [0004](0004-never-auto-post.md) | Nothing is posted to GitHub or ADO without an explicit user action | Accepted |
| [0005](0005-secrets-by-reference.md) | Secrets are stored by reference: file path, keychain item or CLI login | Accepted |
| [0006](0006-settings-scope-cascade.md) | Settings and credentials cascade Global → source → org or project → repo | Accepted |

Template: copy [0000-template.md](0000-template.md).
