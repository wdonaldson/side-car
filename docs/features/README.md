# Feature specs

Each spec is the source of truth for what a feature does. Issues implement slices of a spec; a PR that changes behaviour updates its spec in the same PR. Each spec's epic issue lists its slices and their status.

| ID | Feature | Milestone | Epic |
|---|---|---|---|
| [F01](F01-sources-and-sync.md) | Sources and sync (GitHub and Azure DevOps connectors) | M1 | [#2](https://github.com/wdonaldson/pr-review-dash/issues/2) |
| [F02](F02-full-queue-and-ranking.md) | Full queue and ranking | M1 | [#3](https://github.com/wdonaldson/pr-review-dash/issues/3) |
| [F03](F03-focus.md) | Focus: raised, code owner, mentioned, your PRs | M1, M3 | [#4](https://github.com/wdonaldson/pr-review-dash/issues/4) |
| [F04](F04-provenance-and-ownership.md) | Provenance and ownership (agent PRs) | M1 | [#5](https://github.com/wdonaldson/pr-review-dash/issues/5) |
| [F05](F05-merge-readiness-and-actions.md) | Merge readiness, PR actions, Open in source | M1, M2 | [#6](https://github.com/wdonaldson/pr-review-dash/issues/6) |
| [F06](F06-in-app-review.md) | In-app review: diff, comments, submit, since my last review | M2 | [#7](https://github.com/wdonaldson/pr-review-dash/issues/7) |
| [F07](F07-conversations.md) | Conversations and replies waiting on me | M2 | [#8](https://github.com/wdonaldson/pr-review-dash/issues/8) |
| [F08](F08-bulk-actions.md) | Grouping and bulk actions | M4 | [#9](https://github.com/wdonaldson/pr-review-dash/issues/9) |
| [F09](F09-agentic-review.md) | Agentic review: engines, worktrees, prompts, findings | M3, M4 | [#10](https://github.com/wdonaldson/pr-review-dash/issues/10) |
| [F10](F10-auto-review-rules.md) | Auto-detect and auto-review rules | M3 | [#11](https://github.com/wdonaldson/pr-review-dash/issues/11) |
| [F11](F11-settings-and-scopes.md) | Settings and scoped overrides | M1, M4 | [#12](https://github.com/wdonaldson/pr-review-dash/issues/12) |
| [F12](F12-credentials.md) | Credentials: PAT files, SSH keys, overrides | M1, M4 | [#13](https://github.com/wdonaldson/pr-review-dash/issues/13) |
| [F13](F13-local-storage.md) | Local storage (SQLite) and the local service | M1 | [#14](https://github.com/wdonaldson/pr-review-dash/issues/14) |
| [F14](F14-team-health.md) | Team health and the pilot | M5 | [#15](https://github.com/wdonaldson/pr-review-dash/issues/15) |
| [F15](F15-notifications.md) | Notifications, nudges and digest | M5 | [#16](https://github.com/wdonaldson/pr-review-dash/issues/16) |

## Writing a spec

Use these sections:
- the header block: milestone, status, prototype;
- Problem;
- User stories;
- Behaviour;
- Acceptance criteria (a checklist);
- Platform notes, if GitHub and ADO differ;
- Out of scope;
- Open questions.

Status is one of Draft, Specified, In progress, Shipped (with the release). `skills/prdash-specs/SKILL.md` has the details.
