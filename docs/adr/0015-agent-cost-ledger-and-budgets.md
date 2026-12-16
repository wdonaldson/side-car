# 0015: Agent cost ledger and budgets

- Status: **Accepted** (owner, 2026-12-16), with decision 8: The default engine is `claude -p` on the user's own Claude Code login, because most users have a subscription and no API key. Unattended reviews run on it with a daily run-count cap that leaves headroom for the developer's own use, a "shares your plan" warning at setup, and the queue pausing on a usage-limit event; past the cap, runs wait for the next day or a manual run. An API key is optional, never required; and decision 10: cost and run caps combine by minimum along the scope path, so a source, project or repo can lower a Global cap but never raise it; overrides show the cost delta; a hard ceiling lives only in the config file.
- Date: 2026-12-16
- Deciders: owner

## Context

AC-F00-9.3 requires every engine to estimate before a run, report usage after, and be refused when a budget would be exceeded; AC-F00-9.2 requires that no run is double-billed. The specs name a spend cap but nothing meters, reserves or enforces it. Two billing traps exist: an inherited `ANTHROPIC_API_KEY` and a subscription's usage limit shared with the user's own coding. Research: [agent-cost-and-runner](../../specs/000-architecture-foundation/research/agent-cost-and-runner.md) §1–2.

## Decision

- **One usage interface.** `ReviewEngine.estimate` and `run` return typed `CostEstimate` and `Usage`, with a **billing source** (`subscription`, `api-key`, `azure`, `local-compute`, `ci`, `unknown`) and a **cost basis** (`engine-estimate`, `computed-list-price`, `user-rate`, `none`).
- **Estimates** in three tiers: heuristic (diff size, files, model; priced from a dated table in `shared/pricing`), calibrated (10+ runs for repo, engine and model), neighbours (earlier runs on the same PR). Always a range; pre-flight uses P90. The UI names the tier. F09 starts with a measurement spike; until then dollar figures are placeholders.
- **Ledger.** `cost_ledger` is append-only, integer micro-USD, rows of kind `reserve`, `settle`, `release`, `adjust`. `CostMeter` is the only writer.
  - `reserve` runs in `BEGIN IMMEDIATE` and checks every cap on the job's scope path, so two concurrent runs can't both see "$4 left".
  - `settle` records actuals and releases the difference.
  - A lost result keeps its reservation as the charge, so a crash loop cannot get around a cap.
- **Admission** (`admit(job)`): skip (too large, canary failed: final, with reason), defer (a limit: `not_before` and reason), or reserve and lease.
- **Caps.** Daily spend, per run (also passed as `--max-budget-usd`), runs per day and hour, runs per PR per day, concurrency, turns, wall time, size. Dollar caps bind only runs with a dollar basis; run counts and time bind every engine. No auto-runs when the basis is unknown on a dollar-billed engine.
- **Caps are ceilings** (amends [ADR-0006](0006-settings-scope-cascade.md)): cap keys use `combine: 'min'`. Global caps stay Global; any lower scope may set a lower cap, never a higher one. Overrides that change cost show the projected delta when saved. "No cap" needs typed confirmation and still has a hard ceiling settable only in the config file.
- **Breaker** pauses auto-review on: hourly spend over half the daily cap, a run over 3× its P90, three failures in a row, a failed canary, or a billing-source change. A plan usage-limit event pauses the queue until `resets_at`.
- **Kill switch**: Pause all ([ADR-0009](0009-background-operations-lifecycle.md)).
- **Transparency**: every run records why, what, did, cost and end; the Activity entry carries the cost (AC-F00-8.5). Spend views by rule, scope, engine and day come from the ledger.
- Default values (for example $5/day, $1/run, 20 runs/day, 25 turns, 10 minutes, concurrency 1) are set in the F09 plan after the spike.

## Consequences

- Caps hold under concurrency and crashes; a user can see where every cent went.
- Subscription users get run-count limits that leave headroom for their own Claude Code use.
- Estimates are wrong until calibrated; the UI must say so.
- ADR-0006 gains a combine rule (owner decision 10).

## Alternatives considered

| Option | Why it lost |
|---|---|
| Settle-only accounting | Concurrent runs overshoot; a crash loop spends without a trace |
| Rely on the CLI's `--max-budget-usd` | Per run only, can overshoot, knows nothing of daily or scope caps |
| Caps resolve by nearest scope like other settings | A repo override could raise spend above Global |
| Dollars only | Subscription and local engines have no dollar figure |
