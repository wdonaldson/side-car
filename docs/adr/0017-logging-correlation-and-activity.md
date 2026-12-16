# 0017: Logging, correlation and the Activity log

- Status: **Accepted** (owner, 2026-12-16)
- Date: 2026-12-16
- Deciders: owner

## Context

Constitution XI requires structured, namespaced logs with correlation ids and logger-level redaction, and an in-app Activity log of syncs, agent runs and posts (AC-F00-8.4, 8.5). AC-F00-5.2 requires CI to fail when a token-shaped value reaches a log or the database. Research: [testing-and-logging](../../specs/000-architecture-foundation/research/testing-and-logging.md) §4.

## Decision

- **pino** behind `core`'s `LoggerFactory` (`contracts/logger.ts`); only `core` imports pino. Code calls `log('prdash:<section>:<component>')`. A test fails on a namespace whose section is not in `sections.json`. Every line has a stable `evt`; tests assert on `evt`, never text. ESLint bans `console.*` in `server/` and `shared/`; browser warnings and errors go to `/api/v1/log` (rate-limited) as `prdash:web:*`.
- **Levels**: fatal, error, warn, info (one line per unit of work; default), debug (each outbound call, each rule decision), trace. Filter with `PRDASH_LOG="info,prdash:connectors:*=debug"`; Settings → Diagnostics offers verbose for one hour.
- **Never logged**: PR titles, bodies, diffs, comments (ids only), and secrets.
- **Correlation**: AsyncLocalStorage holds `reqId`, `cycleId`, `eventId`, `jobId`, `runId`, `actionId`, `principalId`; pino's mixin stamps them. The worker restores them from the job row, so one run can be followed from change event to finding across both processes.
- **Redaction in three layers**: (1) a `Secret` type whose `toJSON`, `toString` and `inspect` return `[secret]`, revealed only in HTTP-client and spawn adapters; (2) pino `redact` paths plus a formatter that scans every string with the same pattern set as `check:secrets`; (3) a canary test: fixture credentials hold a unique value, and after sync, a post, an agent run, an export and a diagnostics bundle the test scans logs, transcripts, the database, the export and the bundle for it.
- **Files**: the app owns rotation with `pino-roll`: `<dataDir>/logs/service.log` and `worker.log`, daily or 10 MB, 7 days, 100 MB total. PM2 `error_file` only catches crashes before the logger starts. `prdash logs` pretty-prints and filters.
- **Activity** is a separate, user-facing record in the `activity` section (`contracts/activity.ts`), written only through `activity.record`. Kinds: sync, agent-run, post, settings, criteria, credentials, notify, system. A `post` entry carries the action id, surface, key and confirmation shown; an `agent-run` entry carries trigger, engine, model, turns, tokens, cost and its basis. Shown in Settings → Activity with filters and daily totals; "Show technical log" opens the correlated log lines.
- **Diagnostics bundle** (`prdash diag` or Settings → About): versions, PM2 status, migration history, settings with credential references only, 7 days of logs and Activity, run summaries. Before writing: home directory to `~`, org, repo and user names pseudonymized unless the user opts in, and a final secret scan that aborts on a hit. Nothing is uploaded.

## Consequences

- One run is traceable across processes by id; users see what the app did and what it cost.
- Redaction is proven by a test, not by review.
- The `activity` section is required by many others, so it sits in tier 1.
- Activity has no home epic with ACs yet (owner decision 9).

## Alternatives considered

| Option | Why it lost |
|---|---|
| `debug` | No structure, levels or redaction |
| winston | Slower; redaction is weaker |
| PM2 logs with `pm2-logrotate` | Files differ with and without PM2; diagnostics can't rely on them |
| Activity derived from logs | Logs rotate and are for diagnosis; Activity must be stable and readable |
