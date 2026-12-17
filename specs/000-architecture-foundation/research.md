# Research: F00 Architecture foundation

Phase 0 output of `/speckit-plan`. One entry per decision. The detail and the evidence are in the four reports; this file only records what was decided and why.

| Report | Covers |
|---|---|
| [feature-integration.md](research/feature-integration.md) (FI) | sections, dependency map, domain model, extension points, criteria engine, change events, traceability, conflicts |
| [hosted-future.md](research/hosted-future.md) (HF) | hosted shapes, seams to put in now, what not to build, export format |
| [agent-cost-and-runner.md](research/agent-cost-and-runner.md) (AC) | cost model, budgets, runner under PM2, engine interface, `claude -p` profile, canary |
| [testing-and-logging.md](research/testing-and-logging.md) (TL) | TDD by section, Playwright suites, fixture server, AC traceability, logging, Activity |

No `NEEDS CLARIFICATION` remains in the plan. Questions only the owner can answer are in [owner-decisions.md](owner-decisions.md); each decision below is the recommended default until the owner rules.

## Disagreements between the reports, and how each was resolved

| # | Disagreement | Resolution | Why |
|---|---|---|---|
| D1 | ADR numbers: FI, AC and TL each claimed 0007–0012 for different topics | One sequence, 0007–0020, by topic (see the ADR index in `docs/adr/README.md`). Several proposed ADRs were merged: FI "derived facts" into the criteria ADR; TL "fixture server", "deterministic time" and "AC traceability" into one testing ADR; AC "caps are ceilings" into the cost ADR; AC "engine env" and "hardened profile" into the sandbox ADR; HF H2–H8 into the storage, event, write-path and hosted ADRs. | Fewer, larger ADRs that each answer one question the owner must accept. |
| D2 | Worker as a package (none proposed it outright, but the reports describe the worker differently) vs one package with entry points | One `server` package, entry points `service`, `worker`, `dev` (FI). | Same section code, two composition roots; no duplication. |
| D3 | What the worker does: FI puts sync, consumers and agent runs in it; AC keeps sync and rule evaluation in the server and runs only agents in the worker | FI's split: all background work (scheduler, sync, consumers, criteria, agent runs, housekeeping) in `prdash-worker`; the service only serves and enqueues. | Keeps the service thin and responsive; background work needs one lifecycle (ADR-0009). AC's goal, that a runaway run never restarts the UI, still holds. |
| D4 | PM2 app names: `prdash-service`/`prdash-worker` (FI), `prdash`/`prdash-worker` (TL), `prdash-server`/`prdash-agent-worker` (AC) | `prdash-service` and `prdash-worker`. | Names match the entry points. |
| D5 | Section list: 21 sections (22 since ADR-0023 added the web section `ui`) with `directory`, `facts`, `criteria`, `actions`, `auto-review` (FI) vs 14 with `ranking-and-focus` merged and an `activity` section (TL) | 21 sections: FI's list, with `auto-review` folded into `agent-runner` and TL's `activity` added as a tier-1 section. `service` (server HTTP) and `shell` (web frame, F18) are separate. | F03 alone has 30 ACs, so ranking and Focus split. Auto-review is now mostly criteria data plus a trigger handler; a section of its own adds a suite without adding an owner. Activity is written by many sections, so it must sit low. |
| D6 | Section manifest: `tiers.json` (FI) vs `sections.json` (TL) | One `sections.json` at the repo root holding id, tier, paths, dependsOn, epics, namespace and suites. It generates dependency-cruiser rules, Vitest and Playwright projects and the affected-section map. | One source; `check:sections` compares it with `docs/architecture.md`. |
| D7 | Log namespaces: `prdash:agent:*`, `prdash:git:*` (AC) vs section ids (TL, FI) | Namespace segment is always the section id: `prdash:agent-runner:cost`, `prdash:workspace:worktree`. | Constitution XI ties namespaces to sections. |
| D8 | Log rotation: PM2 `out_file` + `pm2-logrotate` (AC) vs app-owned `pino-roll` (TL) | App owns rotation (pino-roll); PM2 `out_file` off; `error_file` only for crashes before the logger starts. | Same files with or without PM2 and on every OS; the diagnostics bundle knows where they are. Still meets AC-F00-9.1. |
| D9 | Job table: generic `jobs` (FI, HF) vs `agent_job` + `agent_job_event` (AC) | One generic `job` table for every kind; agent detail in `review_run` linked by `job_id`. Job state changes become internal events in `change_event`, not a second event table. | One queue port, one lease mechanism, one tail for the service. |
| D10 | Event tail interval: 250 ms (FI) vs 500 ms (AC) | 250 ms on an indexed `seq`. | Cheap, and keeps event-to-UI under 1 s. |
| D11 | Ledger ids: `INTEGER PRIMARY KEY` (AC) vs ULIDs everywhere (HF) | ULIDs for every app row, ledger included. Integer `seq` only on `change_event`, as a local ordering, never exported as identity. | Exports from several users merge without collisions. |
| D12 | Activity home: `service` (FI) vs `activity` section (TL) vs public-action rows (HF S8) | `activity` section, tier 1. `actions` writes `post` entries through it; HF's audit rows are those entries. | One writer API, many callers. |
| D13 | Review engine contract: `run` only (FI) vs `describe/probe/estimate/run/canary` with typed usage (AC) | AC's contract, on FI's `Extension` base. | AC-F00-9.3 needs estimate and usage through one interface. |
| D14 | Extension points: nine code contracts (constitution VII, epic) vs criteria data kinds + fact providers + operators (FI §5.6) | Keep all nine named; urgency criteria and auto-review rules become **data kinds** of the criteria engine with a schema, registry, built-in pack and contract suite; add fact provider and operator as code contracts; keep a small code `SystemAlertSource` for non-PR urgency (credential expiry, worker down). | Meets AC-F00-2.1 and AC-F00-2.5 at once. Needs a MINOR amendment to VII. |
| D15 | `Viewer` (FI) vs `Principal` (HF) | `Principal` (who is asking). The per-source "me" is a `platform_account` in `directory`. | One name for the hosted seam; viewer-relative facts are keyed by principal. |
| D16 | Settings resolver: four fixed levels (ADR-0006) vs layers (HF S11) vs `ceiling` keys combined by minimum (AC) | Resolver walks an ordered list of layers (today the four of ADR-0006); keys declare `combine: 'nearest' | 'min'`. Caps are `min`. | Both seams are cheap only before the resolver is written. |
| D17 | Bash in the sandbox: ADR-0003 allows `git diff/log/show`; AC drops Bash | Drop Bash; precompute git context into a context folder (ADR-0016 amends 0003). | Bash sandboxing is not a security boundary. |
| D18 | PM2 install: global (implied by AC-F00-9.1), local pinned (TL), optional (AC) | Pinned local dependency, driven only by the `prdash` launcher; `prdash run` works without it. Licence check is an owner decision. | No global install step; no section depends on PM2. |
| D19 | Gate budget: "under 5 minutes" (SC-F00-4) vs `ci` < 90 s and `e2e:affected` < 3 min (TL) | Both: the per-PR gate for a one-section change is under 5 minutes, made of `ci` < 90 s and `e2e:affected` < 3 min. | TL's numbers are the parts of SC-F00-4. |

## Decisions

### R1. Stack
- **Decision**: TypeScript strict, Node 22 LTS, Fastify, TypeBox, `better-sqlite3`, Octokit, `fetch` for Azure DevOps, `execa`, pino, React + Vite + TanStack Query, Vitest, Playwright, PM2. ADR-0001 updated.
- **Rationale**: one language across server, worker, UI and contracts; mainstream tools coding agents know; TypeBox schemas serve Fastify validation, the typed client, settings keys, criteria and packs.
- **Alternatives**: zod (no native JSON Schema for Fastify and packs), Kysely (typed queries, deferred: adds a layer before a second dialect exists), `azure-devops-node-api` (heavy, mostly unneeded), Rust/Tauri, Go/htmx, Electron, .NET (see ADR-0001).

### R2. Sections and tiers
- **Decision**: 21 sections in seven tiers plus two web sections (ADR-0023 later added a third, `ui`: 22 in all); rules in plan.md "The dependency rule". ADR-0007.
- **Rationale**: constitution X; every epic behaviour gets an owner (AC-F00-1.2); a one-section PR runs a small slice.
- **Alternatives**: 14 sections (TL), layers instead of sections (UI/API/domain only; no ownership), one package per section (heavy tooling for a single-user app).

### R3. Process model
- **Decision**: `prdash-service` + `prdash-worker` under PM2, fork mode, one instance each; SQLite as the only channel. ADR-0008.
- **Rationale**: crash isolation for agent runs; no IPC means the one-process `dev` mode behaves identically; the tables are the hosted seam.
- **Alternatives**: single process (a runaway run takes the UI down), worker threads (shared crash domain, harder to kill process groups), PM2 IPC (couples code to PM2), cluster mode (several writers on one SQLite file).

### R4. Background operations lifecycle
- **Decision**: a dedicated lifecycle for unattended work: scheduler in the worker, opt-in start at login, single-instance lock, coalesced catch-up after sleep, wait-with-reason on locked credentials, one Pause all switch, drain-migrate-resume upgrades, start-up cleanup, resource limits, heartbeat banner. ADR-0009.
- **Rationale**: the worker runs when no one is looking; every failure mode must be safe without a person there.
- **Alternatives**: OS cron or launchd timers per job (state split across the OS and the app), relying on PM2 restart alone (no catch-up, no lock, no drain).

### R5. Storage
- **Decision**: async repository ports with a synchronous unit-of-work callback; portable SQL (`ON CONFLICT … DO UPDATE`, no `rowid`, UTC integer ms); ULIDs for app rows and natural keys for platform entities; numbered forward-only migrations with a backup first; `owner_id` on user-owned rows. ADR-0010.
- **Rationale**: HF ranks synchronous storage calls as the most expensive retrofit; exports must merge (F14).
- **Alternatives**: synchronous repositories (cheaper now, a rewrite later), an ORM (Prisma/Drizzle: codegen and migration tooling heavier than needed), event sourcing (FI: current state is the platform's, cached).

### R6. Change-event pipeline
- **Decision**: snapshot plus append-only event log; platform-derived keys; per-consumer cursors in `seq` order, at least once; `pr.discovered` with `backfill=true` on first sync; dry-run replay for Simulate and estimates. ADR-0011.
- **Rationale**: AC-F01-2.4 (exactly one event per occurrence), safe replay, same keys when webhooks arrive.
- **Alternatives**: in-memory emitter (lost on restart, single process only), event sourcing, time-keyed events (duplicates under webhooks).

### R7. API and the click-only write path
- **Decision**: `/api/v1` from TypeBox route schemas and a typed client in `shared`; WebSocket messages `{v, type, …}` carry invalidations only; every write carries an `ActionContext`; only `actions` imports the connector write port. ADR-0012.
- **Rationale**: principles I and IV become a type and a boundary (AC-F00-4.2).
- **Alternatives**: OpenAPI codegen (extra build step), tRPC (couples web to server types beyond `shared`), GraphQL (no need), per-route write checks (by convention only).

### R8. Extension registry and versioning
- **Decision**: built-in only in v1; static registration in `registrations.ts`; semver check at register (major equal, minor ≤ host); API Extractor reports gate version bumps (AC-F00-2.4); extensions contribute their settings keys. ADR-0013.
- **Alternatives**: dynamic plugin loading (needs signing and sandboxing; the epic proposes later), manual version review (erodes).

### R9. Criteria engine (F17)
- **Decision**: versioned JSON criteria over a versioned fact catalog; kinds `view`, `group`, `urgency`, `auto-review`, `risk-tier`, `fast-path`, `bulk-prefilter`, `agent-detector`, `ranking-flag`; three-valued logic; strata; `ai.*` quarantined; floors in code after criteria; stored as a settings collection merged per item; rule packs. ADR-0014.
- **Rationale**: owner requirement and AC-F00-2.5; no kind can post (AC-F17-4.2 by schema).
- **Alternatives**: code-only registries; json-rules-engine, JSONLogic or CEL (weak typing, no explanations, no three-valued logic); SQL views (no per-scope resolution, no explanations).

### R10. Agent cost and budgets
- **Decision**: `ReviewEngine.estimate` (heuristic → calibrated → neighbours, P50/P90); `CostMeter` the only ledger writer; reserve P90 in `BEGIN IMMEDIATE` under every cap on the scope path; settle actuals; a lost result keeps its reservation; caps are ceilings combined by minimum; billing source and cost basis on every run; run-count caps bind every engine; breaker and kill switch. ADR-0015.
- **Rationale**: AC-F00-9.2 (no double-billing), 9.3; the two billing traps (inherited API key, subscription drain).
- **Alternatives**: settle-only accounting (concurrent runs overshoot), trusting the CLI's `--max-budget-usd` alone (it can overshoot and knows nothing of daily caps).

### R11. Agent sandbox
- **Decision**: amend ADR-0003. Read, Grep and Glob only; no Bash, web or MCP tools; precomputed git context; child env from an allowlist plus the chosen credential; repo hooks, settings, MCP servers and `CLAUDE.md` not loaded; pinned CLI with `probe()` checking flags; canary gate; clone snapshot before and after. ADR-0016.
- **Rationale**: AC's top risk: repo hooks and MCP servers run during `-p` with no trust prompt.
- **Alternatives**: keep Bash with an allowlist (not a boundary), containers per run (heavy; hosted shape only).

### R12. Logging, correlation and Activity
- **Decision**: pino behind `core`'s logger factory; `prdash:<section>:<component>`; stable `evt` names; AsyncLocalStorage ids (`reqId`, `cycleId`, `eventId`, `jobId`, `runId`, `actionId`, `principalId`) restored from job rows in the worker; three-layer redaction (`Secret` type, serializer patterns shared with `check:secrets`, canary test); PR text never logged; app-owned rotation; `activity` section with kinds sync, agent-run, post, settings, credentials, notify; diagnostics bundle with pseudonymization and a final secret scan. ADR-0017.
- **Alternatives**: `debug` (no structure), winston (slower, weaker redaction), Activity derived from logs (logs are for diagnosis and rotate).

### R13. Testing and traceability
- **Decision**: `sections.json` drives Vitest projects, Playwright projects and affected detection; test-first for domain logic, with a fails-on-base check (blocking for bugs, advisory for features); fixture platform server in strict mode with a loopback-only network guard; `Clock` and `Ids` ports with a test clock; shots from the same runs; `check:ac` static and results modes; per-AC proof type in `ac-proof.json`. ADR-0018.
- **Alternatives**: `vitest --changed` for the gate (misses SQL and fixture changes), live sandbox APIs in CI (slow, flaky, secrets), screenshot diffs everywhere (churn).

### R14. Hosted seam
- **Decision**: design seams for shape C (hosted queue with local runners), which also covers A. Ports: storage, Principal, account visibility, `TokenSource`, `ChangeSource`, `JobQueue`, review executor, public-action service, `/api/v1`, deployment config apart from settings, resolver layers, log context. No `tenant_id`, no bind-address option, no hosted flag; a fitness test fails if the server can listen beyond loopback. ADR-0019.
- **Alternatives**: build for shape B now (fights principle V), do nothing (HF's retrofit ranking).

### R15. Packaging, upgrades and versions
- **Decision**: `npx prdash` / `npm i -g prdash`; the `prdash` launcher starts PM2 through its API from a pinned local copy; `prdash run` for foreground; semantic versions for the app, each contract, the schema and the export format; backup before every migration; version and migration history in Settings → About; `prdash-export` v1 as the only export format. ADR-0020.
- **Alternatives**: desktop shell now (Tauri: later), global PM2 install (extra step, version drift), Docker (heavy for a laptop tool, breaks keychain and clone access).

### R16. Deferred to feature plans
- Diff and file-content source (API first, clone when present): F06 plan (FI ADR-0014 proposal).
- Directory and teams design: waits for owner decision 6.
- Network destinations for later notification channels (FI ADR-0002 amendment): F15 plan.
- Threat model table: a task under #108, built on ADRs 0012, 0016, 0019.
