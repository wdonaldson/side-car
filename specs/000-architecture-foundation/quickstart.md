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
npm run test:section -- <section>      # its Vitest project
npm run e2e -- --project <section>     # its Playwright suite, or its integration suite for connectors/workspace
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
npm run check:contracts  # API Extractor reports vs main: a changed contract without a version bump fails
npm run check:secrets    # repo, snapshots and test outputs
npm run check:ac         # orphan tags, unproven ticked ACs
```

Each has a deliberately broken sample in `fixtures/fitness/` that the check's own test runs:

| Sample | Expected failure | AC |
|---|---|---|
| `web` imports `server/src/sections/connectors` | `check:deps` names the import | AC-F00-5.1 |
| a section reads `setting_override` directly | ESLint names the resolver to call | AC-F00-5.2 |
| a log call with a `ghp_…` value; a DB write of one | redaction test and canary scan fail, naming file and line | AC-F00-5.2, 8.4 |
| `color: #ff0000` in a component | stylelint names the token to use | AC-F00-5.3 |
| a member removed from `SourceConnector` with the same version | `check:contracts` fails | AC-F00-2.4 |

## 4. Extension points (US2)

```bash
npm run test:contracts                 # every registered implementation runs its contract suite
PRDASH_FIXTURE_PLATFORMS=fake npm run e2e -- --project ranking --grep @AC-F00-2.2
```

Expected: the fake platform's PRs appear in the queue and Focus. `git diff --stat` for the fake connector, fake engine and sample criterion touches only their folders, `packs/test.json` and one line each in `registrations.ts` (SC-F00-1, AC-F00-2.2, 2.3).

## 5. Processes under PM2 (US9)

```bash
npx prdash start          # PM2 (pinned local copy) starts prdash-service and prdash-worker
npx prdash status         # both online; worker heartbeat age
npx prdash open           # opens the browser with the launch token
npx prdash logs --ns prdash:sync:* --follow
```

Prove the ACs:

| AC | Steps | Expected |
|---|---|---|
| AC-F00-9.1 | `kill -9` the worker's pid, then the service's | PM2 restarts each; `<dataDir>/logs/{service,worker}.log` keep rotating |
| AC-F00-9.2 | `npm run e2e -- --project agent-runner --grep @AC-F00-9.2` (fake engine sleeps; the test kills the worker mid-run) | the job is requeued once; the ledger shows one reservation and one settle; Activity shows one run |
| AC-F00-9.3 | `--grep @AC-F00-9.3` | a run over the remaining budget is refused before start, with the reason and the time it will run |
| Background lifecycle | `npx prdash pause`, then `resume`; start a second `prdash run` on the same data dir | runs stop before the next lease; the second worker exits with "another worker holds the lock" |

Foreground without PM2: `npx prdash run` runs both roots in one process.

## 6. Logs and Activity (US8)

```bash
npm run e2e -- --project activity      # AC-F00-8.5
npm run test:section -- core           # redaction and namespace tests (AC-F00-8.4)
npm run report:ac                      # reports/ac-traceability.{json,md} (AC-F00-8.3)
```

Expected: every AC of every pulled feature appears with its proofs and a status (`proven`, `failing`, `flaky`, `skipped`, `unproven`, `orphan`).

## 7. Upgrades (US6)

```bash
npm run e2e -- --project storage --grep @AC-F00-6.1
```

Expected: starting a newer build on a fixture DB from the previous release drains the worker, writes a backup, migrates, resumes, and Settings → About shows the new version and the migration history.

## 8. Proving an AC in a PR

1. Write the test first, titled or tagged with the AC ID; see it fail on an assertion.
2. Implement until green; run `npm run ci` and `npm run e2e:affected`.
3. `npm run evidence` turns the shot manifest into the PR's Evidence block, grouped by AC.
4. If the AC has nothing to drive in a browser, declare its proof type in `specs/<feature>/ac-proof.json` (pending owner decision 3).

See [ADR-0018](../../docs/adr/0018-testing-by-section-and-ac-traceability.md) for the rules and [contracts/](contracts/) for the interfaces each suite exercises.
