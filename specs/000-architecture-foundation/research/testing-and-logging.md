# Research: quality engineering (TDD, end-to-end proof, logging and transparency)

Status: research for F00 (#101), feeding `/speckit-plan`. Implements constitution 1.2.0 principles **X (Proven by section)** and **XI (Transparent by default)**. Assumes ADR-0001 as proposed and PM2 running the service and the background worker. Design rule throughout: **a PR runs the tests of the sections it touches; the full suite runs on `main` and before a release.** That is how these rules stay fast.

## 0. Sections: the key for everything below

`docs/architecture.md` holds the section list for people (constitution X). `sections.json` holds the same list for tools, and `check:sections` fails when the two differ. The manifest drives the Vitest projects, the Playwright suites, affected-section detection, `area:*` labels, log namespaces and the AC report. Working list:

| Section | Code | Epics | Test-first core |
|---|---|---|---|
| `shell` | `server/http`, `web/shell` | F13-2, F03-6.7 | token, Host and Origin checks |
| `connectors` | `server/connectors/*` | F01-1, F01-5 | contract mapping (record-first) |
| `sync` | `server/sync` | F01-2…4 | event pipeline: dedupe, order, replay; rate budgets |
| `ranking-and-focus` | `server/ranking`, `web/focus`, `web/queue` | F02, F03, F04 | signals, urgency, Focus reasons, ownership, snooze wake |
| `review` | `server/review`, `web/review` | F05, F06, F08 | approve unlock, bulk and fast-path eligibility, readiness |
| `conversations` | `server/review/threads`, `web/conversations` | F07 | whose-turn, ordering |
| `agent-runner` | `server/agent`, `server/git` | F09, F10 | rule matching, caps, cost estimates, findings parsing |
| `settings` | `server/settings`, `web/settings` | F11 | resolver (property tests) |
| `credentials` | `server/credentials` | F12 | expiry, file permissions, `Secret` |
| `storage` | `server/store` | F13-1, F13-3 | migrations, retention |
| `metrics` | `server/metrics`, `web/health` | F14 | business hours, p75, coverage |
| `notifications` | `server/notify` | F15 | once per event, nudge eligibility |
| `theming` | `web/tokens`, `server/theme` | F16 | pack validation, contrast |
| `activity` | `server/log`, `server/activity`, `web/activity` | F00, see Q1 | redaction, correlation |

Each entry has the shape `{ id, paths, epics, dependsOn, fixtures }`. `dependsOn` is checked against the dependency-cruiser graph (F00's dependency-rule fitness function), so it cannot drift from the code.

## 1. TDD by section

### Test-first and test-alongside

**Test-first** applies to pure logic, where an AC maps to inputs and outputs and a bug is silent:
- ranking signals, urgency criteria, Focus reasons;
- CODEOWNERS and ADO path-policy matching;
- snooze wake conditions;
- the settings resolver (fast-check over random scope trees, AC-F11-2.4);
- eligibility (approve unlock, bulk approve, fast path, "AI never lowers risk": AC-F09-1.3, AC-F10-1.3);
- whose-turn (AC-F07-1.3);
- cost estimates and caps (AC-F09-3.2, 3.4);
- rule matching (AC-F10-1.1);
- the change-event pipeline (AC-F01-1.3, 2.3, 2.4);
- metrics arithmetic, theme validation, the log redactor, the migration runner.

**Test-alongside** applies to UI layout, connector HTTP mapping (record the fixture, then write the mapping and its contract test), git and worktree plumbing (integration against fixture repos), and PM2 and packaging config. Spikes are exempt and never merge.

### Red-green as an agent workflow

1. From the issue's AC IDs, write tests whose titles start with the ID: `it('AC-F07-1.3: author, last comment someone else's → your turn', …)`.
2. Run `npm run test:section -- conversations` and see them fail on an assertion, not an import error.
3. Implement until green, refactor while green, and commit when `npm run ci` passes. Red states are never committed, so "ci before every commit" still holds.
4. CI checks the order afterwards with the **fails-on-base check**. It copies the PR's new and changed test files onto `main` and runs them there; they must fail.
   - For `type:bug` PRs it blocks: the regression test must reproduce the bug.
   - For features it is advisory: it flags tests that would pass without the change, which prove nothing.

   This adds no ceremony to the agent's work.

### Scoping a PR's tests to its sections

- **Vitest `projects`** (the successor to workspaces) are generated from the manifest, one per section, with `node` or `happy-dom` environments. `npm run test:section -- <id>` runs one.
- **Affected detection** (`scripts/affected.ts`):
  - Take the diff since the merge base and map files to sections by glob.
  - Add every section that transitively `dependsOn` a touched one.
  - Escalate to all sections when the diff touches `package.json`, the lockfile, `sections.json`, test config, `shared/` contracts or the shared `fixtures/contoso/` set.
- The gate runs whole affected projects. `vitest --changed` is for the inner loop only, because the module graph misses SQL and fixture changes.
- **Safety net**: the full suite on `main` after merge. If it fails where the PR's run passed, the fix includes correcting `dependsOn`, so detection improves rather than being bypassed.
- **Speed tactics**:
  - Migrations run once per worker into memory. Each test then gets a copy via `db.serialize()` → `new Database(buffer)`.
  - Tests make no network calls.
  - ESLint runs with `--cache` on changed files; `tsc -b` is incremental.
  - `slowTestThreshold: 300` ms.

### Target run times (warm)

| Loop | Target |
|---|---|
| Watch re-run, one file | < 1 s |
| One section's unit project | < 10 s |
| `npm run ci` (lint changed, typecheck, affected units, static checks) | < 90 s |
| `npm run e2e:affected` | < 3 min |
| Full unit run, on `main` | < 4 min |
| Full e2e, 4 shards, on `main` | < 8 min wall |

CI reports timings per section. A target crossed is a warning naming the slowest tests: fix it, never skip it (constitution X).

## 2. Playwright end-to-end by section

### Suites and tags

- Suites live in `e2e/<section>/`, one Playwright project per section, with Chromium for PRs.
- Every AC a section delivers has a tagged test (constitution X): `test('Critical sorts Now, Today, Soon, score', { tag: ['@AC-F03-1.2'] }, …)`. `--grep @AC-F03-1.2` proves one criterion.
- E2E proves what a user sees and does: rendering, keys, confirmations, the click-to-post path, both platforms (parameterized `github`/`ado`, principle VI). Logic permutations stay in unit tests, which also carry the AC ID.
- A few ACs have nothing to drive in a browser: AC-F11-2.4 (property tests), AC-F00-5.1 (a CI check), AC-F14-1.1 (arithmetic). These are listed in `specs/<feature>/ac-proof.json` as `unit` or `check` proofs. See Q2.

### No live APIs: the fixture server

- Connectors already need configurable base URLs (GHES, AC-F01-1.4). In test mode both platforms point at an in-process **fixture server**. It replays recorded responses keyed by method, path, normalized query and body hash.
- **Scenarios** switch state mid-test: `rate-limited` (AC-F01-3.1), `new-comment` (AC-F01-2.3), `offline` (AC-F01-3.2).
- **The request log** is queryable, so a test can assert "no request was made for an excluded repo" (AC-F01-4.1) and "exactly one comment was posted, to that thread" (AC-F03-3.2).
- **Strict mode**: an unrecorded request fails the test, naming its key. An undici dispatcher also refuses any non-loopback connection.
- **Recording** (`npm run fixtures:record`) runs only on a maintainer machine against sandbox orgs. It writes through the log redactor and is scanned by `check:secrets`. Contract tests (AC-F01-5.1) replay the same recordings.
- Sections other than `connectors` and `sync` boot with **sync off and a seeded database**. Writes still go through the real connector to the fixture server, so the click-to-post path stays real.

### A deterministic clock

- `Clock` and `Ids` ports are the only sources of time and randomness. ESLint bans `Date.now()`, argument-less `new Date()`, `Math.random()` and `randomUUID()` elsewhere in `server/` and `shared/`.
- Test mode starts at a fixed instant. `POST /__test/clock {advance: "1h"}` runs due scheduler jobs synchronously (AC-F03-1.6, snooze, SLA, digest).
- The browser uses `page.clock.install()` at the same instant, with `timezoneId: 'UTC'` and locale `en-US`.
- `/__test/*` and `/__fixtures/*` exist only when the service starts with `--test-mode`, a launch flag no setting or UI can set. The loopback token still applies.

### Screenshots: evidence and spec visuals from the same runs

- `await shot(page, 'AC-F03-1.2', 'critical-sorted')` writes `artifacts/shots/<section>/<AC>--<name>--<theme>.png` and adds it to a manifest (AC, test, commit, theme). The pinned theme, fixed clock and seeded ids keep shots stable.
- `npm run evidence` turns the manifest into the PR's Evidence block, grouped by AC.
- `npm run shots:spec -- F03` re-takes `docs/visuals/F03-focus/` from the built app. These are the "real screenshots from fixture data once built" that constitution IX asks for.
- Pixel-diff assertions (`toHaveScreenshot`) are used only for `theming`. Elsewhere, baseline churn would slow every UI PR.

### What runs where

| When | Runs |
|---|---|
| Inner loop | one spec, UI mode |
| Before marking ready (agent) | `npm run e2e:affected`, with the shots attached |
| CI on each PR push | affected units, affected e2e, static checks, `check:ac` |
| `main` after merge, and before a release | full unit and e2e (sharded), `check:ac --results` |
| Nightly | WebKit and Firefox; the real-engine test (`PRDASH_REAL_AGENT=1`, maintainer runner) |

`skills/prdash-tests/SKILL.md` needs updating: it still says all e2e runs only after `approved-for-ci`.

### Keeping e2e fast

- **Build once**: `vite build` runs only when the web source hash changes, and tests use the built bundle.
- **Seeded SQLite**: `fixtures/build/contoso.sqlite`, cached by the hash of the fixtures and migrations.
- **Shared app boot**: one service per Playwright worker (port 0, its own copy of the data dir). Between tests, `POST /__test/reset` reloads the seed in under 50 ms, instead of a restart.
- **Parallel**: `fullyParallel`; `--shard` on `main`.
- **Retries and flakes**: 0 retries locally, 1 in CI. A test that passes only on retry is reported as flaky and quarantined (`@quarantine` plus an issue link) the same day.
- **Budgets**: 15 s per test, 60 s per section. Exceeding one is a warning.

## 3. AC traceability

**Inputs:**
- the declared ACs from `specs/*/github/epic.md`;
- AC IDs in Vitest titles (the source for static mode, the JSON reporter for results);
- Playwright tags from the JSON reporter (status, flaky);
- the shot manifest;
- `ac-proof.json` for `unit` and `check` proofs.

**Output:** `reports/ac-traceability.{json,md}`, one row per AC with its proofs and a status:

| Status | Meaning |
|---|---|
| `proven` | Its required proof passes. E2E is required unless `ac-proof.json` says otherwise. |
| `failing` | A required proof fails. |
| `flaky` | A required proof passed only on retry. |
| `skipped` | A required proof was skipped. |
| `unproven` | No proof exists. |
| `orphan` | A tag names an ID that no epic declares: a typo, a retired ID, or scope drift. |

**`check:ac`:**
- **Static mode** runs in `npm run ci`, in under 2 s with no test run. It fails on:
  - an orphan tag;
  - a `@quarantine` without an issue link;
  - an AC ticked in the PR (or listed on the linked issue) with no tagged proof in the branch.
- **Results mode** runs in CI. It merges the statuses and writes the PR's AC table to the job summary.

**Consumers:**
- `/speckit-converge`:
  - `unproven` → a gap sub-issue;
  - `failing` → a `type:bug` naming the AC ID;
  - Converged only when every declared AC is `proven` on `main`.
- `/speckit-github-sync` writes "ACs proven n/m, failing k" and the unproven IDs into the epic's Execution block.

## 4. Logging

### Namespaces and library

- **pino**: JSON lines, child loggers, redaction, Fastify's native logger. Only `server/log` imports it.
- Code calls `log('prdash:connectors:github')` and gets a child bound with `{ ns }`. The format is `prdash:<section>:<component>` (constitution XI). A registry test fails on a section that is not in the manifest.
- Examples: `prdash:sync:scheduler`, `prdash:sync:events`, `prdash:agent-runner:queue`, `prdash:agent-runner:run`, `prdash:agent-runner:worktree`, `prdash:storage:migrate`, `prdash:shell:http`.
- **`debug`-style filtering**: `PRDASH_LOG="info,prdash:connectors:*=debug,prdash:agent-runner:run=trace"`. Settings → Diagnostics offers "Verbose logging for 1 hour", which reverts on its own.
- Every line has a stable `evt` (`sync.cycle.done`). Tests assert on `evt`, never on message text.
- ESLint `no-console` applies in `server/` and `shared/`. The web app sends warnings and errors to `/api/log` (rate-limited) under `prdash:web:*`.

### Levels

| Level | Use |
|---|---|
| `fatal` | About to exit: migration failed and restored, port taken |
| `error` | An operation failed with a user-visible consequence |
| `warn` | Degraded but continuing: rate limit, retry, stale, cap reached, canary failed |
| `info` (default) | One line per unit of work: start and stop, sync cycle, agent run, each post, settings change |
| `debug` | Each outbound call (route template, status, ms, rate remaining, platform request id); rule and criterion decisions with reasons |
| `trace` | Shapes and sizes |

PR titles, bodies, diffs and comments are never logged at any level. They are hostile input and customer data, so logs carry ids only (`gh:contoso/api#123`).

### Correlation ids

- AsyncLocalStorage holds the current ids, and pino's `mixin` stamps them on every line:
  - `reqId` (Fastify `genReqId`);
  - `cycleId` (one sync cycle per source);
  - `eventId`;
  - `runId`;
  - `actionId` (the click that authorized a write, carried by every API write, principle IV).
- The worker restores `runId`, `eventId` and `actionId` from the job row in SQLite, so one run can be followed from change event to finding across both PM2 processes.
- `claude -p` stream output goes to `<dataDir>/runs/<runId>/transcript.jsonl`, through the redactor and under F13 retention. The main log keeps a summary line.

### Redaction, enforced by the logger itself (constitution V and XI, AC-F00-5.2)

1. **Type.** Credentials resolve to `Secret`, whose `toJSON`, `toString` and `inspect` return `[secret]`. `reveal()` is allowed only in the HTTP-client and process-spawn adapters (ESLint).
2. **Serializer.**
   - pino `redact` paths: `authorization`, `cookie`, `x-prdash-token`, `*.token`, `*.pat`, `*.password`, `*.apiKey`, `*.secret`.
   - A `formatters.log` hook scans every string value for token shapes and redacts them. It shares one pattern set with `check:secrets`: `ghp_`, `gho_`, `ghs_`, `github_pat_`, ADO PATs after `Basic`, `Bearer`, `sk-ant-`, PEM blocks, and URL userinfo.
3. **Canary test.** Fixture credentials of every reference type hold a unique canary value. The test runs sync, a post, an agent run, an export and a diagnostics bundle. It then scans the logs, transcripts, the database, the export and the bundle for the canary and its base64 form, and fails naming the file and line. One test proves AC-F00-5.2, AC-F13-1.3 and AC-F11-4.1.

### Files under PM2

- `ecosystem.config.cjs` runs `prdash` (the service) and `prdash-worker` (scheduler and auto-review queue).
- The **app owns its log files**: `pino-roll` (a transport off the main thread) writes `<dataDir>/logs/service.log` and `worker.log`. They rotate daily or at 10 MB, are kept 7 days, and are capped at 100 MB in total (Global settings). The same files therefore exist with or without PM2 and on every OS, and the diagnostics bundle knows where to find them.
- PM2's `out_file` is disabled. `error_file` goes to `<dataDir>/logs/crash.log`, which only catches output before pino starts.
- The logger flushes on `SIGINT`.
- `prdash logs [--ns …] [--run <id>] [--follow]` pretty-prints the logs.

### Transparency: the Activity log

Logs are for diagnosis. **Activity is for the user** (constitution XI): a readable record of what the app did on their behalf.

- **Storage**: the SQLite table `activity`, written through one API (`activity.record(kind, data, ctx)`) and kept under F13 retention.
- **What it holds**: no secrets, and no PR text beyond the id and title already in the store.

| Kind | Shows |
|---|---|
| `sync` | Source, duration, PRs and events changed, API calls and rate remaining, partial or skipped with the reason |
| `agent-run` | Queued, started, finished or skipped; the rule or click that triggered it; engine, model, turns, tokens, **cost**, duration; raised or not |
| `post` | Comment, vote, merge, reviewer change or nudge; **the click** (surface and key, for example "Focus card → Reply, ⌘↵"); the confirmation shown; the platform's link to the result |
| `settings` | Key, scope, old → new |
| `credentials` | Tested, expiring or failed (the reference name only) |
| `notify` | What was sent, the channel, and why |

- **Structural link to principle IV**: every connector write takes a required `ActionContext` (actionId, surface, confirmedAt). The single write path records the `post` entry from the platform's response. A post without a click does not compile, and no post can skip Activity.
- **The view**: Settings → Activity, not the top nav (constitution VIII).
  - Filters by kind, PR, source and date.
  - Daily totals of runs, cost and posts.
  - "Show technical log" on an entry shows its correlated, redacted log lines.
- **Diagnostics bundle**: Settings → About, or `prdash diag`. A zip containing:
  - versions (app, contracts, schema, OS, Node), PM2 status and migration history;
  - settings, with credentials as reference type only;
  - 7 days of logs and Activity;
  - run summaries.

  Before writing it, the app:
  1. replaces the home directory with `~`;
  2. pseudonymizes org, repo and user names unless the user opts in;
  3. re-runs the secret scan. A hit aborts the bundle and names the file.

  The user sees the file list before saving. Nothing is uploaded.

## 5. The rules (one line each, with enforcement)

AGENTS.md already carries the two summary rules. These are the detailed set for `skills/prdash-tests` and `skills/prdash-security`.

- Every section has a Vitest project, a Playwright suite and fixtures in `sections.json`, matching `docs/architecture.md`. *`check:sections`.*
- Section logic is test-first: new tests must fail on `main`. *Fails-on-base check (advisory).*
- A bug fix starts with a failing regression test tagged with the AC ID. *Fails-on-base check (blocking for `type:bug`).*
- Every AC a PR delivers has a tagged e2e test, or a declared `unit`/`check` proof. *`check:ac`.*
- Tags name only AC IDs an epic declares. *`check:ac` orphans.*
- Tests never reach a live API. *Fixture-server strict mode, loopback-only dispatcher.*
- Time and ids come from `Clock` and `Ids`. *ESLint.*
- Run `npm run e2e:affected` before marking ready, and attach its shots. *PR template; affected e2e in CI.*
- `npm run ci` covers affected sections in under 90 s; `main` runs everything. *CI timing summary.*
- A flaky test is quarantined with an issue the same day. *CI flaky report, `check:ac`.*
- Log only through `log('prdash:<section>:<component>')`. *ESLint `no-console`, namespace registry test.*
- Never log PR content or a secret. *Redactor, canary test.*
- Credentials are `Secret`, revealed only in client adapters. *Type, ESLint.*
- Every public write carries an `ActionContext` and records Activity. *Type, e2e per post kind.*
- Every agent run records trigger, model, tokens and cost in Activity. *`agent-runner` tests.*
- Bundles and exports pass the secret scan before they are written. *Canary test.*

## 6. Proposed ADRs and open questions

### Proposed ADRs

The numbers are provisional, since other F00 research may claim some of them.

1. **ADR-0007 Test architecture**: the manifest, Vitest projects, Playwright suites, affected detection, run tiers and budgets.
2. **ADR-0008 Fixture platform server**: record, scrub and replay; scenarios; strict mode; network guard.
3. **ADR-0009 Logging and correlation**: pino, namespaces, ids, three-layer redaction, app-owned rotation under PM2.
4. **ADR-0010 Activity log and diagnostics bundle**: `ActionContext`, pseudonymization. User-visible, so it needs the owner.
5. **ADR-0011 Deterministic time and ids**.
6. **ADR-0012 AC traceability and evidence**: tags, `check:ac`, the shot manifest, where screenshots live.

### Open questions for the owner, ranked

1. **Which epic holds the Activity and diagnostics ACs?** Constitution XI requires Activity, but no epic has testable ACs for it yet. Proposed: a "Transparency" user story in F13.
2. **May non-UI ACs be proven by unit or check tests alone?** Constitution X reads as e2e for every AC. Proposed: yes, declared per AC in `ac-proof.json`.
3. **Where do PR screenshots live?** Proposed: CI artifacts and the job summary; commit only `docs/visuals/` when the spec shots change.
4. **The `approved-for-ci` gate**: with affected e2e on every PR push, keep the gate only for live-API contract tests? Proposed: yes.
5. **Is the fails-on-base check blocking for features too?** Proposed: advisory for features, blocking for bugs.
6. **PM2**: a global install, or a pinned local dependency behind `prdash start`? Proposed: local.
7. **Diagnostics bundle**: pseudonymize names by default? Proposed: yes.
8. **Who owns the sandbox orgs and recording credentials?** Proposed: the owner, on a maintainer machine.
9. **May sync tick an epic's AC checkboxes when proven on `main`?** That is status, not scope. Proposed: yes.
