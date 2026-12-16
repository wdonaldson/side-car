# 0002: Local-first, one loopback service and one SQLite file

- Status: Accepted
- Date: 2026-12-16
- Deciders: owner

## Context

Reviewers need access to their own GitHub and Azure DevOps credentials, their local clones, and an AI engine they are licensed for. A hosted service would have to hold everyone's tokens and code, which is a large security and compliance burden for an internal tool.

## Decision

- The app runs on each user's machine as one process that serves the UI and API on `127.0.0.1` only.
- All state lives in one SQLite file, by default `~/.review-queue/review-queue.db` (configurable): the PR and thread cache, review runs and findings, viewed state, drafts, settings and overrides, prompts, rules and metrics events.
- The API requires a per-launch token and rejects unexpected `Host` and `Origin` headers.
- The only network destinations are the configured GitHub and Azure DevOps hosts and the chosen AI engine.

## Consequences

- No server to run or secure; each user's data stays on their machine.
- Team health ([F14](https://github.com/wdonaldson/pr-review-dash/issues/15)) starts from what each user can see. A shared, team-wide view needs a later decision (export, or a small shared service).
- Backup, export and vacuum are user features ([F13](https://github.com/wdonaldson/pr-review-dash/issues/14)).
