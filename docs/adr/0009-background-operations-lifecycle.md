# 0009: Background operations lifecycle

- Status: **Accepted** (owner, 2026-12-16)
- Date: 2026-12-16
- Deciders: owner

## Context

Sync, auto-reviews, the digest and cleanup run when no UI is open: overnight, after sleep, while the screen is locked, during an upgrade. Nobody is there to notice a stampede, a wrong credential or a zombie process. [ADR-0008](0008-process-model-and-job-queue.md) defines the processes and the queue; this ADR defines how unattended work starts, stops, waits, recovers and reports. It does not repeat the queue mechanics.

## Decision

**What runs unattended**: sync polling, auto-review jobs, the daily digest, and cleanup (worktrees, retention, run folders, temp files). All of it is jobs in the worker. **Nothing unattended ever posts**: background code has no `ActionContext` ([ADR-0012](0012-api-and-click-only-write-path.md)).

**Statelessness.** Each agent run is a fresh engine process with no session (`--no-session-persistence`); the worker keeps no state between jobs that SQLite does not hold. Any restart is safe.

**Scheduler.** Event-driven (change events enqueue jobs) plus timers in the worker, persisted as `job.not_before` rows: per-source poll, `clock.tick` each minute, digest time, nightly housekeeping. No OS cron or launchd timers.

**Start at login.** Opt-in: `prdash autostart on` installs the PM2 startup entry for the user (launchd on macOS, systemd user unit on Linux) and `pm2 save`; `off` removes it. If the app is not running, nothing runs; on next start it catches up as below. Foreground `prdash run` runs background work only while it is open, and the UI says so.

**Single instance.** The worker takes an exclusive lock file (`<dataDir>/run/worker.lock`, pid + start time) and a `worker_heartbeat` row. A second worker on the same data dir exits with a dedicated code that PM2 does not restart (`stop_exit_codes`) and logs "another worker holds the lock". A stale lock (dead pid or start time mismatch) is taken over. The service does the same for its port and token file.

**Sleep, wake and offline.**
- A heartbeat gap over 3× the interval means the machine slept: leases are extended, not expired.
- Missed ticks **coalesce** into one: one poll per source, one digest at most, never a replay of every missed minute.
- Sources restart with jitter (0–30 s each) and respect rate budgets.
- Deferred agent runs are revalidated (PR still open, head unchanged), expire after 24 h, and may use at most 50% of the new day's budget ([ADR-0015](0015-agent-cost-ledger-and-budgets.md)).
- Offline: sync jobs wait with reason `network` and retry with backoff; the UI shows the cache as stale.

**Credentials unavailable** (keychain locked, CLI login expired, file missing): the job moves to `waiting` with reason `credential`, retries on backoff (and on `credential.status.changed`), and records one Activity entry, not one per retry. It **never falls back** to another credential or scope.

**Pause all.** One switch: `$PRDASH_HOME/PAUSE`. Set from the UI header, `prdash pause` / `prdash resume`, and later the tray. The worker checks it before every lease, so it works with the service down. Pausing cancels running agent jobs through the signal ladder ([ADR-0016](0016-agent-sandbox-hardening.md)) and records `system: paused`. Sync can optionally continue (setting, default on); agent runs and digests stop.

**Upgrades while jobs run.** A new version starts by asking the running worker to **drain** (`worker_heartbeat.draining`): stop leasing, let running jobs finish up to the wall timeout, otherwise cancel them. Then back up, migrate ([ADR-0010](0010-storage-ports-ids-and-migrations.md)), and resume. Jobs carry `payload_version`; handlers accept the current and previous version; anything older fails with reason "re-queue after upgrade".

**Start-up cleanup** (every worker start, before leasing):
1. Requeue or fail expired leases (ADR-0008).
2. Kill orphan engine processes by process group, only when pid and start time match the job row.
3. Remove worktrees not in the registry, and temp and context folders older than a day.
4. Record one `system: worker-recovered` Activity entry listing what was cleaned.

**Resource limits.**
- Concurrency (default 1, maximum 4); one active run per PR; `git fetch` serialized per clone.
- Engine processes run at lower CPU priority (`os.setPriority`, nice 10).
- Worktree disk quota (Global), oldest idle first.
- Power and network hold nothing (#652, replacing owner decision 16). The worker does not read the battery or the network, there is no setting for either, and no job waits for them: a laptop on battery or on a metered connection syncs, indexes and reviews as it does on a charger. What does hold work is Pause all, active hours for unattended work, the cost caps and a platform's rate limit, and each says so (Sync now answers 409 `paused` while Pause all is on).

**Reaching a user who isn't looking.** Results land in Focus (raised PRs) and Activity, shown on next open with a "while you were away" summary. An OS notification is opt-in only. Never a post, never an email in phase 1.

**Health.** The worker writes its heartbeat every 15 s. The service shows a "Background worker not running" banner when it is older than 45 s, with the command to start it. `prdash status` prints both.

**Logs per run.** `<dataDir>/runs/<day>/<runId>/` (meta, redacted argv and env keys, prompt, stream, result, findings, clone check), kept 30 days or 500 MB.

**Disable and uninstall.** `prdash disable` runs `pm2 delete` for both apps, `pm2 save`, and removes the startup entry if we installed it. `prdash uninstall` does the same and offers, with confirmation, to remove the data dir.

## Consequences

- Unattended work is safe by default: paused by one switch, never posting, never switching credentials, never stampeding after sleep.
- Start at login and OS notifications need owner defaults ([owner decisions](../../specs/000-architecture-foundation/owner-decisions.md) 15 and 17).
- More start-up work: cleanup must stay under 2 s on a normal data dir.

## Alternatives considered

| Option | Why it lost |
|---|---|
| OS cron or launchd timers per job | State split across the OS and the app; hard to pause, test or uninstall |
| PM2 `cron_restart` | Restarts processes on a schedule; no catch-up, no coalescing |
| Start at login on by default | Surprising for a tool that can spend money unattended; calm-by-default (VIII) |
| Fall back to the source-level credential when a project credential is unavailable | Silently changes identity and access; violates ADR-0006's intent |
| Replay every missed tick after wake | Stampede of polls and runs; spends the new day's budget on stale PRs |
