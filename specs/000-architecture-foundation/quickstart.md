# Quickstart: validating the architecture

How a contributor proves the F00 architecture once the M0 scaffold (#18) has landed. Nothing here runs before that. Commands are the ones the scaffold must provide; if one is missing, that is a scaffold bug.

## Prerequisites

- Node 22 LTS, git 2.40+.
- For agent checks only: the Claude Code CLI at the pinned minimum version. Not needed for anything else.
- No GitHub or Azure DevOps credentials: every test uses the fixture platform server.

```bash
npm ci
npm run build          # tsc -b, vite build (cached by source hash)
```

## 1. The gate

```bash
npm run ci             # lint (changed files), typecheck, affected unit projects, static checks, check:ac (static)
npm run e2e:affected   # Playwright projects of the touched sections
```

Expected: `ci` under 90 s and `e2e:affected` under 3 min on a 2020-era laptop for a one-section change (AC-F00-8.2, SC-F00-4). CI prints per-section timings.

To see what a change touches:

```bash
npx tsx scripts/affected.ts --base origin/main     # prints sections, then why (paths, dependsOn, escalation)
```

Touching `package.json`, the lockfile, `sections.json`, test config, `packages/shared` or `fixtures/contoso/` escalates to every section.

## 2. One section at a time

```bash
npm run test:section -- <section>    # its Vitest project (one per section with code, generated from sections.json; an unknown name lists them)
npm run e2e -- --project "<section>-*" # its Playwright suite at phone, tablet and desktop (one project per viewport, `<section>-desktop` for one)
npm run e2e -- --grep @AC-F03-1.2      # one acceptance criterion
```

| Section | What its suite proves first |
|---|---|
| `service` | token, Host and Origin checks; loopback-only bind; version endpoint |
| `storage` | migrations from every prior version on a fixture DB; backup before migrate; restore on failure |
| `credentials` | `Secret` never serializes; file-permission warning; expiry |
| `settings` | resolver properties (fast-check), Global-only, `min` combine for caps |
| `criteria` | operator tables, three-valued logic, `ai.*` rejected in guarded kinds, floors as trace nodes, `bench:criteria` < 50 ms |
| `activity` | one entry per sync, run and post, with the click and the cost |
| `connectors` | the contract suite on recordings for GitHub, Azure DevOps and the fake platform |
| `workspace` | detached worktree, user clone unchanged, cleanup, disk cap |
| `sync` | exactly one event per occurrence, replay, `backfill` on first sync |
| `agent-runner` | reserve/settle, refusal before start, lease recovery, canary gate |
| `actions` | no write without an `ActionContext`; bulk cap of 5; stale head refused |
| others | their own domain logic, tagged with their ACs |

## 3. Fitness checks (US5)

```bash
npm run check:deps       # dependency-cruiser rules generated from sections.json
npm run check:sections   # sections.json matches the table in docs/architecture.md
npm run check:contracts  # API reports vs main: a changed contract without a version bump fails
npm run check:secrets    # repo, snapshots and test outputs
npm run check:ac         # orphan tags, unproven ticked ACs
```

Each has a deliberately broken sample, held inside the check's own test (`scripts/test/check-*.test.ts`, `tools/eslint-rules` tests), that fails it:

| Sample | Expected failure | AC |
|---|---|---|
| `web` imports `server/src/sections/connectors` | `check:deps` names the import | AC-F00-5.1 |
| a section reads `setting_override` directly | ESLint names the resolver to call | AC-F00-5.2 |
| a log call with a `ghp_…` value; a DB write of one | redaction test and canary scan fail, naming file and line | AC-F00-5.2, 8.4 |
| `color: #ff0000` in a component | stylelint names the token to use | AC-F00-5.3 |
| a member removed from `SourceConnector` with the same version | `check:contracts` fails | AC-F00-2.4 |

## 4. Extension points (US2)

```bash
npx vitest run --project contracts     # the contract kits, and every registered implementation runs its kit in its own section's project
npm run check:contracts                # API reports vs main
# AC-F00-2.2 (the fake platform's PRs in the queue and Focus) has no e2e yet: T073, blocked by the F02 and F03 screens
```

Expected once T073 lands: the fake platform's PRs appear in the queue and Focus. `git diff --stat` for the fake connector, fake engine and sample criterion touches only their folders, `fixtures/packs/sample.json` and one line each in `registrations.ts` (SC-F00-1, AC-F00-2.2, 2.3).

## 5. Processes under PM2 (US9)

The launcher is `server/src/bin/prdash.ts`. From a clone, run it by name with `npx prdash` (the server workspace's `bin` entry, linked by `npm install`); the examples below write `prdash` for that. An installed release has `prdash` on the PATH. Give it a scratch data dir so it never touches yours: `PRDASH_HOME=$(mktemp -d) PM2_HOME=$PRDASH_HOME/pm2 PRDASH_PORT=0 PRDASH_NO_OPEN=1`.

```bash
prdash start          # PM2 (pinned local copy) starts prdash-service and prdash-worker
prdash status         # both online; worker heartbeat age
prdash open --print   # prints the one-use launch address (it does not contain the token)
prdash logs -n 20     # the last lines of both logs; -f follows
prdash stop
```

Without PM2, or to try it in one terminal: `npm start` (or `npx prdash run` with no pull request) runs the service and the worker in one foreground process on the same data dir and database. It prints the address, refuses to start if the PM2 apps already run, and Ctrl-C stops both. Background work then lasts only while that terminal is open. `npx prdash run <pr>` is unchanged: it queues one manual review.

Prove the ACs:

| AC | Steps | Expected |
|---|---|---|
| AC-F00-9.1 | `kill -9` the worker's pid, then the service's | PM2 restarts each (new pid in `prdash status`); `<dataDir>/logs/prdash-{service,worker}.N.log` keep rotating |
| AC-F00-9.2 | `npx vitest run --project service recovery` (fake engine sleeps; the test kills the worker mid-run) | the job is requeued once; the ledger shows one reservation and one settle; Activity shows one run |
| AC-F00-9.3 | `npx vitest run --project agent-runner cost` | a run over the remaining budget is refused before start, with the reason and the time it will run |
| Background lifecycle | `prdash pause`, then `resume`; start a second worker (`node --import tsx server/src/bin/worker.ts`) on the same data dir | runs stop before the next lease; the second worker exits with code 75 (another instance holds the lock) |


## 6. Logs and Activity (US8)

```bash
npx vitest run --project activity      # AC-F00-8.5 (no Playwright project: the Activity screen is not built)
npx vitest run --project core          # redaction and namespace tests (AC-F00-8.4)
npm run check:ac                       # every AC of every pulled feature with its proof kind (the static half)
npm run report:ac -- --run             # runs Vitest, then writes reports/ac-traceability.{json,md} (AC-F00-8.3); add --e2e for Playwright
```

Expected: every AC of every pulled feature appears with its proofs and a status (`proven`, `failing`, `flaky`, `skipped`, `unproven`, `orphan`). Without `--run` the report reads the last `reports/results/vitest.json` and `playwright.json`; a test proof with no result shows as `skipped`.

## 7. Upgrades (US6)

```bash
npm run e2e -- --project storage --grep @AC-F00-6.1
```

Expected: starting a newer build on a fixture DB from the previous release drains the worker, writes a backup, migrates, resumes, and Settings → About shows the new version and the migration history.

## 8. Proving an AC in a PR

1. Write the test first, titled or tagged with the AC ID; see it fail on an assertion.
2. Implement until green; run `npm run ci` and `npm run e2e:affected`.
3. Take the shots with `shot(page, testInfo, 'AC-Fnn-x.y', 'name')` from `e2e/support/shots.ts`, run the tests with `PRDASH_EVIDENCE=1`, then `npm run evidence` writes the PR's Evidence block (grouped by AC, a column per viewport) to `reports/evidence/EVIDENCE.md`. Attach the pictures to the PR; do not commit them. `npm run shots:spec -- F02` re-takes the committed spec visuals in `docs/visuals/F02-*`.
4. If the AC has nothing to drive in a browser, declare its proof type in `specs/<feature>/ac-proof.json` (pending owner decision 3).

See [ADR-0018](../../docs/adr/0018-testing-by-section-and-ac-traceability.md) for the rules and [contracts/](contracts/) for the interfaces each suite exercises.

## Result of the first run (T069, 2026-12-16, main at 73baaf5, macOS, Node 24)

Run in a clean worktree, command by command, with the launcher on a scratch data dir (deleted afterwards). "Works" means the command ran and gave the expected output.

| Section | Result |
|---|---|
| Prerequisites, `npm run build` | Works. |
| 1. Gate | `npm run ci` works (lint, typecheck, every static check, the affected unit projects, the stories). `npm run e2e:affected` and `npx tsx scripts/affected.ts --base origin/main` work and say "nothing to run" on a clean tree. The "under 90 s for a one-section change" budget was not measured: this run touched several sections, so the affected step ran 23 projects. |
| 2. One section | Works with the corrected commands above. `npm run test:section` and `--project <section>` (without the viewport suffix) did not exist and are replaced. |
| 3. Fitness checks | `check:deps`, `check:sections`, `check:contracts`, `check:secrets` and `check:ac` all pass; each has its broken sample in its own test. There is no `fixtures/fitness/` folder, corrected above. |
| 4. Extension points | The contract kits and the fake platform's, fake engine's and sample pack's tests run. The `PRDASH_FIXTURE_PLATFORMS` switch and the queue and Focus proof of AC-F00-2.2 do not exist yet: T073 (#264). The sample criteria pack is `fixtures/packs/sample.json`. |
| 5. Processes under PM2 | Works: `start` (database created at schema 6, service and worker online), `status`, `open --print`, `pause` and `resume`, `stop`. `kill -9` of the worker and of the service were each restarted by PM2 within 8 s with a new pid and a fresh heartbeat; the rotated logs are `prdash-{service,worker}.N.log`. A second worker on the same data dir exits with code 75. Not met as written: `npx prdash` (no bin on the PATH), `logs --ns` (the launcher has `-n` and `-f` only). |
| 6. Logs and Activity | The redaction and namespace tests run. `npm run report:ac` and the status column (`proven`, `failing`, `flaky`, `skipped`, `orphan`) do not exist; `check:ac` reports 29 of 67 ACs with a proof and lists the 38 unproven. |
| 7. Upgrades | Works: `npm run e2e -- --project "storage-*" --grep @AC-F00-6.1` passes at all three viewports. |
| 8. Proving an AC in a PR | Steps 1, 2 and 4 work. `npm run evidence` and `npm run shots:spec` (ADR-0018) do not exist. |

Gaps handed to `/speckit-converge`, not fixed here: the traceability report with per-test status (built since, T075); `npm run evidence` and `shots:spec` (built since, T076); `logs --ns` (the `prdash` command by name is built since: T077); `PRDASH_FIXTURE_PLATFORMS` (with AC-F00-2.2); the budget checks marked "coming" in `docs/architecture/budgets.json` (`bench:criteria`, `perf:diff-open`, `bench:api`).
