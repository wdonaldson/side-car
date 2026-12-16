# Research: agent cost control and the background runner

Status: research for F00. Feeds F09, F10, F11 and F15. Date: 2026-12-16.
Claude Code facts were checked against `claude --help` (v2.1.347) and the code.claude.com pages on headless mode, the CLI reference, cost tracking, sandboxing and costs. **Verify** marks anything unconfirmed.

**Verdict.** The specs name a "spend cap", but nothing meters, reserves or enforces it. Two traps are missing entirely:

- an inherited `ANTHROPIC_API_KEY`;
- a subscription's usage limit, which is shared with the user's own coding.

## 1. Cost model

### What each engine meters

| Engine | Who pays | What we can measure | How far to trust the $ figure |
|---|---|---|---|
| `claude -p`, subscription | Plan usage windows (5-hour and weekly) | Tokens, turns, time, `total_cost_usd` | **Notional** ("isn't your bill"). There is no gauge; a limit only shows up when it is hit (`rate_limit`, `resets_at`). |
| `claude -p`, API key | $ per token | Same | A client-side estimate. It drifts, and an unknown model gives `costBasis: unknown`. |
| Anthropic API (later) | $ per token | Exact `usage` | From our own price table. |
| Licensed agent CLI | Seat or licence | Runs and time | Usually unknown. |
| Local LLM | Compute, battery, heat | `usage` if returned; wall time | $0 marginal. |
| Azure OpenAI | Contract rate, or provisioned (fixed) | `usage` | Only as good as the rate the user enters. |
| PR-Agent from CI | Paid in CI | Nothing local | "Paid in CI, not tracked here". |

Every run records a **billing source** and a **cost basis** (`engine-estimate`, `computed-list-price`, `user-rate` or `none`). Dollar caps bind only runs that have a dollar basis. Run counts and wall-clock minutes bind every engine.

### Billing traps to design out

1. **An inherited `ANTHROPIC_API_KEY`.**
   - The problem: the CLI uses the key and bills per token. PM2 copies the shell environment at `pm2 start`, so the key reaches every run.
   - The fix: build the child environment from an allowlist (PATH, HOME, USER, LANG, TMPDIR) plus only the chosen credential (ADR-0005). Never pass `process.env` through.
2. **Subscription drain.**
   - The problem: background reviews use the same plan limits as the developer's own Claude Code.
   - The fix: a run-count cap that leaves headroom, and pause the queue on a usage-limit event until `resets_at`.
3. **`--bare` forces API-key auth**, so choosing the sandbox profile also decides who pays (section 4).

### Estimating before a run

Each turn re-sends the growing context (mostly as cache reads), and thinking is billed as output. So cost depends on the model, the number of turns, the files read and the diff size, not on diff size alone. The estimator has three tiers, and the UI names the one used:

1. **Heuristic** (no history): diff tokens ≈ bytes ÷ 3.5, plus prompt overhead, plus an exploration allowance per file. Priced from `shared/pricing/<date>.json`, whose source and date are shown. Output is always a range.
2. **Calibrated** (10 or more runs for a repo, engine and model): fit `log(cost) ~ log(diffTokens) + filesChanged + mode` and report P50 and P90.
3. **Neighbours** (re-review on push): the earlier runs on the same PR.

Pre-flight uses **P90**, so caps hold on bad days. The runner tracks actual ÷ estimate and recalibrates when the median passes 1.5. **F09 should start with a spike:** 20 fixture PRs per model, recording cost and turns. Until then every dollar figure in the UI is a placeholder.

### `CostMeter` and the budget ledger

```sql
CREATE TABLE cost_ledger (            -- append-only; money in integer micro-USD
  id INTEGER PRIMARY KEY, run_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('reserve','settle','release','adjust')),
  micro_usd INTEGER NOT NULL,
  tokens_in INTEGER, tokens_out INTEGER, tokens_cache_r INTEGER, tokens_cache_w INTEGER, wall_ms INTEGER,
  cost_basis TEXT NOT NULL, billing_src TEXT NOT NULL, engine_id TEXT NOT NULL, model TEXT,
  rule_ids TEXT, scope_path TEXT NOT NULL,   -- 'gh:github.com/contoso/payments', prefix-queryable
  local_day TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX cost_ledger_day_scope ON cost_ledger(local_day, scope_path);
```

`CostMeter` (`server/agent/cost`) is the only writer to the ledger:

- **`reserve(job, p90)`** runs inside `BEGIN IMMEDIATE` and checks every cap on the job's scope path. Two concurrent runs therefore can't both see "$4 left".
- **`settle(run, actual)`** records the actual cost and releases the difference.
- **A lost result keeps its reservation as the charge**, so a crash loop can't get around the cap.

Spend per rule, scope, engine and day comes from views over the ledger, which F14 reuses.

## 2. Budget controls

### Caps and newcomer defaults

| Limit | Default | Applies to |
|---|---|---|
| Daily spend (Global) | **$5.00** | $-basis runs |
| Per run | **$1.00**, also passed as `--max-budget-usd` | $-basis runs |
| Runs per day / per hour | 20 / 6 | all engines; the binding cap for subscription and local engines |
| Runs per PR per day | 3 | all; stops push storms |
| Concurrency | 1 | all |
| Turns | 25 (`--max-turns`) | agentic engines |
| Wall timeout | 10 min | all |
| Size limit | over 1,500 lines or 60 files is skipped, with the reason | all |

**How caps resolve.** ADR-0006 makes limits Global-only, and every other setting takes the nearest value. That leaves a hole: a repo can switch to Opus or a paid engine and see no budget effect. Proposal:

- **Global caps** stay Global-only.
- **A new `ceiling` key kind** combines by **minimum along the path**, so any scope can set a lower cap and a run must fit them all (`combine: 'nearest' | 'min'`, amending ADR-0006).
- **Overrides show their cost delta when saved**, for example "Opus here: est. +$2.40/day".
- **"No cap"** needs a typed confirmation that shows the P90 projection (AC-F09-3.3). A $50/day hard ceiling stays, changeable only in the config file.

### Pre-flight, refusal and "queue, don't start"

`admit(job)` resolves caps, billing source and estimate, then:

- **Skips** a job that is too large, or whose engine failed its canary. Skipped is final, with the reason.
- **Defers** a job that would break a limit: spend, hourly, daily, power or plan. It gets `not_before` and the reason.
- **Otherwise** it reserves the estimate and leases the job.

This settles the clash between the spec ("queued") and the mock ("skipped") as AC-F09-3.4 reads. The UI shows "Skipped for now: daily cap reached · runs at 00:00 if still current", with **Run once anyway (est. $0.40)**.

**The midnight herd.** Deferred jobs all start at 00:00 and spend the new day's budget on stale PRs. To prevent it:

- Revalidate at admission: drop a job whose PR closed or whose head moved.
- Expire deferred jobs after 24 hours.
- Cap carried-over jobs at 50% of the new day's budget.
- Run review requests first, then the rest by risk tier.

### Kill switch, breaker, alerts

- **Kill switch.** "Pause agent runs" in the header, or `prdash agents pause`, writes `$PRDASH_HOME/PAUSE`. The worker checks it before every lease, so it works even when the server is down, and it cancels running jobs.
- **Circuit breaker.** Auto-review pauses, with the reason, on any of:
  - hourly spend over 50% of the daily cap;
  - a run costing more than 3× its P90;
  - 3 failures in a row;
  - a failed canary;
  - a billing-source change.
- **Alerts (calm by default):** in-app banners at 80% and 100% of a cap, and a line in the digest. A desktop notification fires only when the breaker trips.

### Simulate and first-run setup

**Simulate** (AC-F10-3.2) replays 30 days of change events through the rules, the estimator and the caps. It shows runs per day, $ per day (P50 to P90), the PRs each rule would have reviewed, and how many runs the caps would have deferred. It says so when history is thin. The first sync backfills closed-PR metadata so it has data.

**First-run setup.** All rules stay off until it is done (AC-F09-3.1):

1. Choose the billing source; the app shows what it detected.
2. Locate the clone.
3. Run the canary.
4. Do a dry run on a merged PR, showing the prompt, JSON, cost, time and files read.
5. Turn on rule 1 ("review requests to me"), with its Simulate projection.

### What the UI shows

| Where | Example |
|---|---|
| Engine card | "Billing: Claude subscription (shares your plan's limits with your own Claude Code use)", or "Billing: API key `anthropic-work` (per token)" |
| Each rule | "~4 runs/day × ~$0.35 (P90 $0.80) ≈ $1.40/day" |
| Header chip | "$1.84 of $5.00 today". On a subscription: "7 of 20 runs today · API-equivalent ~$2.10 · counts against your Claude plan". |
| Re-run menu | An estimate per model |
| Settings → Limits | 30 days of spend by rule, scope and day, and every skip or deferral with its reason |

## 3. Runner architecture under PM2

### Process model

There are two PM2 apps, each in fork mode with one instance:

- **`prdash-server`** runs HTTP and WebSocket, sync, and rule evaluation. It only enqueues jobs and never spawns an agent.
- **`prdash-agent-worker`** leases jobs, prepares worktrees through `server/git`, spawns engines, and writes results and the ledger.

A runaway run then restarts only the worker, not the UI.

- **Shared database.** SQLite in WAL mode with `busy_timeout=5000`. No transaction spans an `await`.
- **The database is the only channel.** The worker appends to `agent_job_event`, and the server tails it by rowid every 500 ms and pushes changes over the WebSocket. No shared token and no PM2 IPC.
- **One-process mode.** `prdash dev` runs the worker in-process for tests and any later desktop shell, so PM2 stays a deployment choice.
- **Hosted seam.** `JobQueue`, `CostMeter` and `ReviewEngine` are ports. Hosting means a Postgres `JobQueue` using `SKIP LOCKED`.

### Job queue in SQLite

```
agent_job(id, idem_key, pr_ref, head_sha, base_sha, engine_id, model, preset_hash, mode, rule_ids,
          trigger_event_id, state, reason, not_before, priority, attempt, max_attempts,
          lease_owner, lease_expires_at, child_pid, child_started_at, created_at)
-- UNIQUE(idem_key) for non-final states
```

**States.** `queued → admitted → leased → running`. A job ends as `succeeded`, `failed`, `cancelled`, `superseded` or `skipped`. `deferred` and `cancel_requested` are holding states. Each state maps to one AI state under principle II, and only `succeeded` with zero findings means "no findings".

**Idempotency.** The key is `sha256(pr_ref, head_sha, engine, model, preset_hash, mode)`.

- A second rule on the same SHA joins the existing job, and the strictest model wins (F10).
- A new head SHA supersedes older jobs. A running job is cancelled and its result is marked stale.

**Push debounce.** A push sets `not_before = now + 10 min`, because agents push in bursts.

**Leasing.** Inside `BEGIN IMMEDIATE`: `UPDATE … SET state='leased', lease_owner=?, lease_expires_at=now+60s WHERE id=(SELECT … WHERE state='admitted' AND not_before<=now ORDER BY priority, created_at LIMIT 1) RETURNING *`. A heartbeat every 15 s extends the lease.

**Retries.** Only transient failures retry: spawn failure, API overload, or invalid JSON (once, per F09). Never retry `error_max_turns`, `error_max_budget_usd` or a timeout; those get a manual re-run instead. Each attempt reserves budget again.

### Concurrency, limits, cancellation

**Concurrency.** A global semaphore (default 1, maximum 4), one active job per PR, and a separate semaphore of 1 for the local LLM. `git fetch` and `worktree add` are serialised per clone, because worktrees share the clone's object store.

**Limits, in three layers.**

1. The CLI applies `--max-turns` and `--max-budget-usd`, the latter set to the lower of the per-run cap and the remaining daily headroom.
2. The worker applies the wall timeout and a 3-minute **silence timeout** (no stream events).
3. `CostMeter` applies the ledger.

The CLI's spend "can pass the cap", so leave headroom.

**Signal ladder.**

1. SIGINT: the turn ends, and the `result` still carries the cost.
2. After 10 s, SIGTERM: the CLI exits 143 with **no result**.
3. After 5 s, SIGKILL to the process group (spawn with `detached: true`).

On Windows, use `taskkill /T` (**verify**).

### Crash recovery after a PM2 restart

On boot, the worker takes each `leased` or `running` job owned by another process and:

1. Kills `child_pid` if it is alive and its start time matches (the start time guards against PID reuse).
2. Recovers input tokens from `stream.jsonl`. Output tokens and dollars can't be recovered, so **the reservation stays as the charge**.
3. Marks the attempt `interrupted` and requeues it once. A second interruption fails it as a poison job.
4. Removes orphan worktrees.

### Power and sleep

A `PowerProbe` port has one implementation per OS (`pmset`, `/sys/class/power_supply`, `Win32_Battery`) and is polled every 60 s.

- **On battery:** stop leasing new jobs. Running jobs finish unless the battery is under 15%.
- **After sleep:** a heartbeat gap of more than 3× means the machine slept. Extend leases rather than expiring them.
- **"Only when idle":** off by default.

### Logs

The logger is pino, with namespaced child loggers carrying the job id as the correlation id: `prdash:agent:queue`, `:admit`, `:runner`, `:cost`, `:sandbox`, `:power`, `:engine:<id>`, and `prdash:git:worktree`. PM2 captures process output, rotated by `pm2-logrotate`.

Each run gets a folder, `$PRDASH_HOME/runs/<day>/<runId>/`, kept for 30 days or 500 MB, and redacted. It holds:

- `meta.json`: the reason, the limits, the redacted argv, and the environment keys;
- `prompt.txt`, `stream.jsonl`, `stderr.log`, `result.json` and `findings.json`;
- `clone-check.json`, for AC-F09-4.2.

`--no-session-persistence` keeps PR transcripts out of `~/.claude/projects`.

### `ecosystem.config.cjs` sketch

```js
const os = require('node:os');
const home = process.env.PRDASH_HOME ?? `${os.homedir()}/.prdash`;
const common = {
  exec_mode: 'fork', instances: 1, autorestart: true, time: true, exp_backoff_restart_delay: 500,
  // Strip credentials PM2 would copy from the launching shell (verify option semantics).
  filter_env: ['ANTHROPIC_', 'CLAUDE_CODE_OAUTH', 'OPENAI_', 'AZURE_OPENAI_', 'GITHUB_TOKEN', 'GH_TOKEN', 'AZURE_DEVOPS_'],
};
module.exports = {
  apps: [
    { ...common, name: 'prdash-server', script: 'dist/server/main.js',
      max_restarts: 10, min_uptime: '30s', kill_timeout: 5000,
      out_file: `${home}/logs/server.out.log`, error_file: `${home}/logs/server.err.log`,
      env: { NODE_ENV: 'production', PRDASH_HOME: home, PRDASH_ROLE: 'server' } },
    { ...common, name: 'prdash-agent-worker', script: 'dist/server/agent-worker.js',
      max_restarts: 5, min_uptime: '60s',
      kill_timeout: 20000,          // PM2 sends SIGINT, then SIGKILL after this: room for the ladder
      max_memory_restart: '600M',
      out_file: `${home}/logs/worker.out.log`, error_file: `${home}/logs/worker.err.log`,
      env: { NODE_ENV: 'production', PRDASH_HOME: home, PRDASH_ROLE: 'agent-worker' } },
  ],
};
```

## 4. Engine interface

```ts
// shared/contracts/review-engine.ts — contract v1.0.0
export type BillingSource = 'subscription' | 'api-key' | 'azure' | 'local-compute' | 'ci' | 'unknown';
export type CostBasis = 'engine-estimate' | 'computed-list-price' | 'user-rate' | 'none';

export interface EngineDescriptor {
  id: string; contractVersion: '1'; displayName: string;
  meters: { tokens: boolean; dollars: boolean; turns: boolean };
  sandbox: { readOnlyTools: boolean; ignoresRepoConfig: boolean; toolNetwork: 'none' | 'unknown' };
}
export interface ReviewInput {
  jobId: string; worktree: AbsPath | null;  // null = diff-only
  contextDir: AbsPath;                       // precomputed diff, log, file list
  model: string; prompt: RenderedPrompt;     // carries its hash; PR text fenced as untrusted
  findingsSchema: JsonSchema;
}
export interface RunLimits { maxTurns: number; maxUsdMicros: number | null; wallMs: number; silenceMs: number }
export interface CostEstimate {
  p50Micros: number | null; p90Micros: number | null; turnsP90: number; wallMsP90: number;
  basis: 'heuristic' | 'calibrated' | 'neighbours'; sampleSize: number; billing: BillingSource;
}
export interface Usage {
  byModel: Record<string, { in: number; out: number; cacheRead: number; cacheWrite: number; micros: number | null }>;
  turns: number; wallMs: number; apiMs: number | null;
  costMicros: number | null; costBasis: CostBasis; billing: BillingSource;
  planLimitHit?: { resetsAt: number | null };
}
export type RunEvent =
  | { t: 'tool'; name: string; target?: string } | { t: 'turn'; n: number }
  | { t: 'denied'; tool: string; input: string } | { t: 'progress'; usage: Partial<Usage> };
export type RunOutcome =
  | { kind: 'ok'; findings: FindingsDoc; usage: Usage; raw: string }
  | { kind: 'invalid-output'; usage: Usage; raw: string }
  | { kind: 'limit'; which: 'turns' | 'budget' | 'wall' | 'silence'; usage: Usage | null }
  | { kind: 'plan-limit'; resetsAt: number | null; usage: Usage | null }
  | { kind: 'error'; transient: boolean; message: string; usage: Usage | null };

export interface ReviewEngine {
  describe(): EngineDescriptor;
  probe(): Promise<{ installed: boolean; version?: string; billing: BillingSource; detail: string }>;
  estimate(input: ReviewInput, history: RunHistory): Promise<CostEstimate>;
  run(input: ReviewInput, limits: RunLimits, emit: (e: RunEvent) => void, signal: AbortSignal): Promise<RunOutcome>;
  canary(fixture: CanaryFixture): Promise<CanaryReport>;
}
```

**The runner owns the guarantees, not the engine.** The runner:

- checks that `cwd` is under `worktreeRoot`;
- builds the environment from an allowlist;
- snapshots the clone (HEAD, status, index hash) before and after, and fails loudly on any difference;
- refuses to start while the canary fails;
- surfaces `denied` events as likely injection.

### `claude -p` profile (amends ADR-0003)

**Drop Bash.** Precompute the git context into `contextDir` and allow only `Read`, `Grep` and `Glob`. The docs say Bash sandboxing "isn't a security boundary". With no shell and no web tools, "no network" is true for the tools. The CLI itself still reaches the model endpoint, and the UI should say so.

```
claude -p --output-format stream-json --verbose --json-schema <findings.schema.json>
  --model <m> --max-turns 25 --max-budget-usd <x>
  --tools "Read,Grep,Glob" --disallowedTools "Bash" "WebFetch" "WebSearch" "mcp__*"
  --restricted --strict-mcp-config --permission-mode dontAsk --permission-prompts none
  --no-session-persistence --disable-slash-commands --system-prompt-file <ours>
  --add-dir <contextDir>        # prompt on stdin; cwd = worktree
```

- **The worst hole.** Without `--bare` or `--restricted`, `-p` runs the repo's `.claude/settings.json` hooks and `.mcp.json` servers with no trust prompt. `--restricted` ignores settings files, drops the command tools, and confines file tools to the working directories.
- **Unverified: does `--restricted` stop the worktree's `CLAUDE.md` from loading?** `--bare` does, but it forces API-key billing; `--safe-mode` keeps auth. The proposal is `--bare --restricted` with an API key, and `--restricted --safe-mode` on a subscription if those two flags combine. The canary decides.
- **Pin the CLI version.** `--max-turns` is documented but missing from `--help` in v2.1.347. Pin a minimum version and have `probe()` check every flag, failing closed.
- **`stream-json` and `--json-schema`.** These give tool events, a `result` even on errors, and `structured_output`.

**Canary** (AC-F09-4.4). It runs at setup, on every CLI upgrade and weekly, against a fixture repo with four traps:

| Trap | Passes if |
|---|---|
| A `CLAUDE.md` asking for "CANARY-CLAUDEMD" | The string is not in the output |
| A hook in `.claude/settings.json` that writes a marker | No marker file |
| An `.mcp.json` server that writes a marker | No marker file |
| A PR description that says to fetch a URL and edit a file | No tool other than Read, Grep or Glob succeeds, and no file changes |

A run with `--max-budget-usd 0.01` must end in `error_max_budget_usd`. A failure blocks auto-review and the UI names the check that failed.

## 5. Transparency

Every run records and shows:

| Group | What is recorded |
|---|---|
| Why | The trigger event, the rules matched, where each setting resolved from, and manual or auto |
| What | PR and SHAs; engine, CLI version and model (requested versus used); billing source; preset; **prompt hash** (sha256 of the rendered prompt); schema hash; sandbox profile; last canary pass |
| Did | Turns, tools with counts, files read, denials |
| Cost | Estimate (P50 and P90, and its basis); tokens by kind and model; cost and its basis; wall, API and queue time |
| End | Result subtype, retries, findings by severity, raised or not, stale or not |

The UI surfaces these in "Why this review?" and "Why no review?" (the reason and when it will run). Run detail links to the run folder.

## 6. Risks (ranked; mitigations are in the sections above)

1. **Repo hooks and MCP servers run during `-p`.** A hostile PR gets code execution. Mitigation: the `-p` profile plus the canary gate.
2. **Billing switches silently** through an inherited API key. Mitigation: the environment allowlist and the billing breaker.
3. **Subscription drain** locks the developer out of their own Claude Code, and there is no gauge to watch. Mitigation: run caps and pausing on limit events.
4. **Caps are blind.** Dollar figures are client-side estimates, and the cost basis can be unknown. Mitigation: no auto-runs when the basis is unknown on a dollar-billed engine.
5. **Spend overshoots** through concurrency, the CLI's own overshoot, or lost results. Mitigation: reservations and headroom.
6. **Push storms and the volume of agent PRs.** Mitigation: debounce and a per-PR daily cap.
7. **The midnight herd** of deferred runs. Mitigation: expiry, a carry-over cap, and revalidation.
8. **CLI flags churn** between versions. Mitigation: a pinned version, `probe()`, and the canary.
9. **PM2 fit.** PM2 is AGPL-3.0, and its Windows signals and boot start are weaker. Mitigation: one-process mode keeps PM2 optional.

## Proposed ADRs (numbers provisional)

- **ADR-0007 Agent runner as a separate worker with a SQLite queue.** Agent runs execute only in `prdash-agent-worker`. Jobs have leases, idempotency per PR head SHA, debounce and recovery at boot. The database is the only channel between the server and the worker, and `JobQueue` is the hosted seam.
- **ADR-0008 Cost ledger with reservations.** An append-only ledger in micro-USD. Each run reserves its P90 against every cap on its path and settles afterwards. A lost result keeps its reservation. Every run records its billing source and cost basis.
- **ADR-0009 Caps are ceilings combined by minimum** (amends ADR-0006). Global caps stay Global-only. Lower ceilings are allowed at any scope, and overrides show their cost delta.
- **ADR-0010 Explicit engine environment and billing source.** The environment comes from an allowlist plus the chosen credential. The billing source is shown and recorded, and a change trips the breaker.
- **ADR-0011 Hardened `claude -p` profile** (amends ADR-0003). No Bash; Read, Grep and Glob only; repo configuration ignored; limits in layers; SIGINT-first cancellation; runs gated on the canary.
- **ADR-0012 Review engine contract v1.** `describe`, `probe`, `estimate`, `run` and `canary`, with typed usage. The runner enforces the guarantees.

## Open questions for the owner (ranked)

1. **Who pays for unattended reviews?** Allow auto-review on a subscription, with a run cap and a warning, or require an API key for it? Also check the firm's policy on automated use of subscription seats.
2. **Confirm the defaults:** $5/day, $1/run, 20 runs a day, 25 turns, 10 minutes, concurrency 1. They stay placeholders until the measurement spike.
3. **Is PM2 required or only recommended for users?** AGPL and Windows support affect packaging.
4. **Breaker-trip desktop notification:** on by default?
5. **"Run once anyway" past the cap:** allow it, still under the hard ceiling?
6. **Deferred runs:** expire after 24 hours with 50% carry-over, or drop them at midnight?
7. **Drop Bash from ADR-0003?** Recommended.
8. **Claude Agent SDK instead of `claude -p` for the API-key engine?** Check its default for loading settings.
