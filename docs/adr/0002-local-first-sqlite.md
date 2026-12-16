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
- Team health ([F14](https://github.com/wdonaldson/side-car/issues/15)) starts from what each user can see. A shared, team-wide view needs a later decision (export, or a small shared service).
- Backup, export and vacuum are user features ([F13](https://github.com/wdonaldson/side-car/issues/14)).

## Alternatives considered

| Option | Why it lost |
|---|---|
| A hosted multi-user service | It would hold everyone's tokens and code: a large security and compliance burden for an internal tool (Context) |
| A desktop shell (Electron, Tauri) from day one | A window is not needed to prove the queue, and it is heavy ([ADR-0001](0001-tech-stack.md)); the loopback service can be wrapped in one later |
| A shared database for a team | Needs a server to run and secure; team-wide views are a later decision (Consequences), and ports keep a second adapter possible ([ADR-0010](0010-storage-ports-ids-and-migrations.md)) |
