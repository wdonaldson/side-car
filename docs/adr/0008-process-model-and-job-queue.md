# 0008: Process model: service and worker under PM2, SQLite job queue

- Status: **Accepted** (owner, 2026-12-16). Amended (2026-12-16): `bin/dev.ts` is the development and e2e server (the app on fixtures, no database, no worker), not the "both in one process" entry point. Running both roots in one process without PM2 is foreground mode (`npm start`, `prdash run` with no PR), built as its own entry point; see the spec's "PM2 not installed" edge case.
- Date: 2026-12-16
- Deciders: owner

## Context

The constitution names PM2 to run the local service and a background worker. AC-F00-9.1 and 9.2 require crash restart, rotated logs, and jobs recovered exactly once. The reports disagreed on what the worker does and how the processes talk. Research: [feature-integration](../../specs/000-architecture-foundation/research/feature-integration.md) §6, [agent-cost-and-runner](../../specs/000-architecture-foundation/research/agent-cost-and-runner.md) §3, [hosted-future](../../specs/000-architecture-foundation/research/hosted-future.md) S6.

## Decision

- **One `server` package, three entry points**: `bin/service.ts`, `bin/worker.ts`, `bin/dev.ts` (both in one process). No separate worker package.
- **Two PM2 apps**, fork mode, one instance each:
  - `prdash-service`: loopback HTTP and WebSocket, reads, user writes (drafts, viewed marks, settings, actions), enqueues jobs.
  - `prdash-worker`: scheduler, sync, event consumers, criteria evaluation, agent runs, digest, housekeeping. Its lifecycle is [ADR-0009](0009-background-operations-lifecycle.md).
- **SQLite is the only channel.** WAL, `busy_timeout=5000`. The service enqueues into `job`; the worker writes `change_event`; the service tails `change_event.seq` every 250 ms and pushes `invalidate{keys, seq}` over the WebSocket. No PM2 IPC; no code imports `pm2` except the launcher.
- **Job queue port** (`contracts/job-queue.ts`): one generic `job` table for every kind, with dedupe key, `not_before`, priority, lease (60 s, heartbeat 15 s), attempts and `payload_version`. Leasing runs in `BEGIN IMMEDIATE`. Handlers are idempotent. Payloads hold ids, not data.
- **Recovery** on worker start: expired leases go back to `queued` once; a second interruption fails the job as poison. A lost agent result keeps its budget reservation ([ADR-0015](0015-agent-cost-ledger-and-budgets.md)), so no run is double-billed.
- **Logs**: the app rotates its own files (`pino-roll`); PM2 `out_file` is off and `error_file` catches only crashes before the logger starts ([ADR-0017](0017-logging-correlation-and-activity.md)).
- `ecosystem.config.cjs` is in the repo: `max_memory_restart` 300 MB (service) and 600 MB (worker), `kill_timeout` 20 s for the worker so the engine signal ladder can finish, exponential restart backoff.

## Consequences

- A runaway agent run restarts only the worker; the UI stays up.
- `prdash run` (one process, no PM2) behaves identically, which is what tests use.
- Every background effect is a row, so it is visible, recoverable and the seam for a hosted queue.
- Two writers share one SQLite file: writes must stay short, and no transaction may span an `await`.

## Alternatives considered

| Option | Why it lost |
|---|---|
| One process | A runaway run or a memory leak in the runner takes the UI down |
| Worker threads | Shared crash domain; process-group kill of engines is harder |
| Worker runs agent jobs only; sync and rules in the service | Two places run background timers; two lifecycles to get right |
| PM2 IPC or a local socket between processes | Couples code to PM2; breaks one-process mode; another surface to secure |
| PM2 cluster mode | Several writers on one SQLite file |
| A separate `agent_job` table and event table | Two queues and two tails; the generic table covers it |
