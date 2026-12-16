# F13 Local storage and the local service

**Epic:** [#14](https://github.com/wdonaldson/pr-review-dash/issues/14)

- Milestone: M1
- Status: Specified
- Prototype: Settings → Local storage

## Problem

The app is deployed locally, so it needs a simple, safe local store and a local server that other websites can't abuse.

## Behaviour

- One SQLite file (WAL mode). The default path is `~/.review-queue/review-queue.db` and is configurable.
- **Stored**:
  - PR and thread cache;
  - review runs and findings;
  - viewed files and last-reviewed commits;
  - drafts and unsent text;
  - settings and every scope override;
  - prompts and rules;
  - change events and metrics.
- **Not stored**: tokens, PATs, SSH keys, license keys or API keys ([ADR-0005](../adr/0005-secrets-by-reference.md)).
- Plain SQL migrations, numbered, run at start-up. A backup is taken before each migration.
- **Retention** for review runs: 30 days, 90 days (the default) or a year.
- **Actions**: export settings and prompts, back up the database, vacuum, clear the cache (keeping settings and history).
- **Local service**: binds `127.0.0.1` only; a per-launch token; rejects unexpected `Host` and `Origin`; opens the browser at start.

## Acceptance criteria

- [ ] A fresh start creates the database and runs all migrations. A second start runs none.
- [ ] A failed migration restores the backup and reports the error.
- [ ] Requests without the token, or with a foreign `Origin` or `Host`, are rejected (test with DNS-rebinding style headers).
- [ ] Export contains no secrets.
