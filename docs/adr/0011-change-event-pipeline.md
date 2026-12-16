# 0011: Change-event pipeline

- Status: **Accepted** (owner, 2026-12-16)
- Date: 2026-12-16
- Deciders: owner

## Context

Sync must emit normalized, idempotent change events that ranking, Focus, urgency, auto-review and metrics consume (FR-004, #105). Repeated polls and overlapping searches must produce one event per occurrence (AC-F01-1.3, 2.4), and the same keys must work when webhooks arrive later. Research: [feature-integration](../../specs/000-architecture-foundation/research/feature-integration.md) §6, [hosted-future](../../specs/000-architecture-foundation/research/hosted-future.md) S5.

## Decision

- **Snapshot plus log.** Sync upserts the PR cache and appends to `change_event`. The log triggers recomputation and feeds metrics; it is not the source of current state.
- **Kinds.** External: `pr.discovered`, `pr.opened`, `pr.pushed`, `pr.updated`, `pr.reopened`, `pr.merged`, `pr.closed`, `pr.moved`, `comment.added`, `mention.received`, `thread.resolved`, `review.requested`, `reviewer.removed`, `vote.changed`, `check.changed`, `policy.changed`. Internal: run, action, settings, criteria, credential, sync-cycle, `clock.tick`, `snooze.woke`, pause. The list is in `contracts/change-events.ts`.
- **Idempotency.** Keys come from platform facts, never poll time: `push:<pr_key>:<sha>`, `comment:<platformId>`, `vote:<pr_key>:<reviewer>:<value>:<platformTs>`, ADO `pr:<id>:iteration:<n>`. `UNIQUE(source_id, event_key)` with `ON CONFLICT DO NOTHING`.
- **Consumers** keep a cursor in `consumer_cursor` and process strictly in `seq` order, at least once. Side-effecting consumers dedupe on their own keys (run: PR + head + rule-set hash; notification: kind + subject + day). Metrics order by platform time.
- **First sync** emits `pr.discovered` with `backfill=true`, never `pr.opened`, so connecting a source does not auto-review every open PR.
- **Replay.** Derivations recompute from current state, so resetting a cursor is safe. Simulate (AC-F10-3.2) and cost projections are a **dry-run replay** of the last 30 days through the same consumers (`dryRun: true`).
- **`ChangeSource` port**: phase 1 is the poller; webhooks plus a slower reconciliation poll can implement the same port later.

## Consequences

- Duplicate polls and later webhooks never double-trigger runs or notifications.
- One mechanism serves live processing, Simulate and estimates.
- F01 must add the kinds other epics need (`pr.reopened`, `pr.updated`, `reviewer.removed`, `thread.resolved`, `policy.changed`, `pr.moved`, `pr.discovered`).
- The log grows; retention (90 days default) is a Global setting.

## Alternatives considered

| Option | Why it lost |
|---|---|
| In-memory event emitter | Lost on restart; single process only |
| Event sourcing | Platform owns current state |
| Keys from poll time or a counter | Duplicates once webhooks or overlapping searches arrive |
| A message broker (Redis, NATS) | A second runtime on every laptop for no gain |
| Separate simulation engine | Two implementations of the same rules drift |
