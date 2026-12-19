# Contributing to PR Review Dash

Thanks for helping. This page is for people. Coding agents start at [AGENTS.md](AGENTS.md), which points to the same rules plus area skills.

## Before you start

- Read [docs/vision.md](docs/vision.md) to see what the product is for, and [docs/development-model.md](docs/development-model.md) for how work flows.
- Pick from the [project board](https://github.com/users/wdonaldson/projects/1), in the *Agent queue* or *Prioritized backlog* view. Issues labelled `good first issue` are small and self-contained.
- Check what is already open, drafts included, so two people don't build the same thing.

## Getting it running

You need Node 22 or later. From the repo root:

```bash
npm install
npm run dev     # builds the web shell, starts the service on 127.0.0.1:4317 and opens it
npm run ci      # lint, typecheck and tests; run before every commit
```

The service prints a link with a launch token; it refuses any request without that token. Set `PRDASH_NO_OPEN=1` to skip opening the browser and `PRDASH_PORT` to change the port.

### Task lists

A PR does not tick its task in `specs/<NNN>-*/tasks.md`: `npm run tasks:sync` does, from GitHub, after a train (a task is ticked when its issue is closed by a merged PR that names the task; `npm run tasks:sync -- --commit --issue N` puts the ticks on their own branch and PR, never on main). A PR edits a task line only to change its text, never a neighbour's, and a blank line stands between every two task lines so two PRs on neighbouring tasks merge without a conflict. `npm run check:tasks-layout` (part of `npm run ci`) fails when two task lines touch; `npm run check:tasks-layout -- --write` fixes it. The reason, and the same rule for the other files every PR used to edit, is [ADR-0025](docs/adr/0025-hotspot-files-one-file-per-contribution.md).

### Tests

```bash
npm run ci              # lint, typecheck, every check:* script (npm run checks), then only the affected Vitest projects
npm test                # every Vitest project (what main runs after a merge)
npm run affected        # print which sections and projects your change touches (git diff against origin/main)
npx playwright install chromium   # once, to run the e2e tests; no script installs browsers for you (add firefox webkit for PRDASH_E2E_BROWSERS=all)
npm run e2e             # every Playwright project, against the built web shell served by the local service (Chromium; PRDASH_E2E_BROWSERS=all adds Firefox and WebKit)
npm run e2e:affected    # only the affected Playwright projects (3 minutes; what a pull request runs in CI)
npm run test:stories:affected   # only the stories of the affected sections (what a pull request runs in CI)
npm run perf           # the timing budgets (cold start, memory, queue render); slow, not part of ci. See docs/architecture/quality-attributes.md
npm run test:stories     # every Storybook story as a test in a browser (renders, runs its play function, axe), light and dark; part of npm run ci
```

Source files are held to a size: ESLint warns past 400 lines and fails past 600 (tests, stories and end-to-end specs are not counted). A long file is where merge conflicts come from, so split it by concern. A file that cannot be split yet is listed in `scripts/lib/size-limits.ts` with the task that splits it; add a line there only with a task from tasks.md, and remove it in the PR that does the split. `npm run report:hotspots` prints the files touched by the most merged changes in the last seven days (a report, it never fails), so a new hotspot shows before it hurts.

A mocked platform's API is one file per area, `mocks/<platform>/src/routes/<area>.routes.ts` (pull requests, checks, organisations, ...); a file exports a `RouteGroup` and the generated `routes/index.ts` lists them. Add an endpoint to the area's file, or a new area as a new file, then run `npm run gen -- mock-routes` (`npm run checks` fails when an index is stale). `server.ts` keeps what every request goes through: faults, authentication, rate limits, the control routes.

What a web section gives the app (its screens, its Settings panels, its bar status, its notice) is one file, `web/src/compose/<name>.contribution.tsx`; a Settings panel carries its own `order` (numbers with gaps). Run `npm run gen -- web-compose` after adding one (`npm run checks` fails when the list is stale). `main.tsx` and `Shell.tsx` list no section.

What the app frame carries across every screen (the session and its "signed out" message, the toasts, the note on a place that is gone, the "Open in" hosts, the sample-data banner, the sync notice) is one file each, `web/src/shell/app/ext/<name>.ext.tsx`, exporting a `ShellExtension`: its `order` (numbers with gaps), and any of `provide` (outside the frame), `wrap` (inside it, may use hooks) and `notice` (the first by `order` that returns something is shown). `Shell.tsx` names none: run `npm run gen -- shell-ext` after adding one (`npm run checks` fails when the index is stale).

A section's fixtures in the development server (`npm run dev`, which the browser tests run against) are one file, `server/src/bin/dev-parts/<name>.dev.ts`; run `npm run gen -- dev-parts` after adding one (`npm run checks` fails when the list is stale).

A schema migration is one file, `server/src/sections/storage/migrations/<version>-<section>.ts`, and what `storage` exports is one file per feature in `server/src/sections/storage/exports/`; run `npm run gen -- storage-registry` after adding either (`npm run checks` fails when a list is stale). If two PRs take the same version number, the check names both files: the PR merged second renames its file and version to the next free number.

`packs/sample-pack.json` is generated from the mocks and the storage schema (`npm run build:sample`) and stays committed (ADR-0024): a PR that changes `mocks/`, a scenario or the schema rebuilds it. If it conflicts when you merge main, take either side of the file and run `npm run build:sample`; do not merge its rows by hand.

The built-in criteria (views, urgency rules, risk tiers and the rest) are one file per criterion in `packs/builtin/`, named `<order>-<id>.json` (numbers with gaps, so a new one goes between two without renaming). `packs/builtin.json` is assembled from them, git ignores it, and `npm run build:builtin` writes it; `npm run check:builtin` validates the folder.

A fact provider is registered by its own file, `server/src/fact-providers/<name>.provider.ts`, and what `facts` exports is one file per feature in `server/src/sections/facts/exports/`; run `npm run gen -- fact-registry` after adding either (`npm run checks` fails when a list is stale).

A new check is a file, `scripts/checks/<name>.ts` (a script that exits non-zero when it fails), and a new generator is a file, `scripts/generators/<name>.ts` (it writes what it generates and, with `--check`, fails when that is not what is committed). `npm run checks` runs every check file, every generator with `--check` and every `check:*` script of `package.json` (all but `check:speckit`, which needs a pull request); `npm run gen` runs the generators (`npm run gen -- <name>` one, `npm run gen -- --list` lists them). Neither `ci:core` nor `package.json` is edited to add one (ADR-0025). The older `check:*` and `gen:*` scripts keep working and move to files one at a time. `npm run checks -- --list` prints what runs.

A section's settings keys, a connector, the Focus reasons and the mock engine are registered by their own file, `server/src/registration/<name>.registration.ts` (ADR-0013 still holds: built-ins are registered in the repository, never loaded from outside it); run `npm run gen -- registration` after adding one (`npm run checks` fails when the list is stale).

A job of the worker is one file, `server/src/worker-compose/<name>.contribution.ts` (its handlers, its recurring spec and its job kind), and the service's wiring is `server/src/compose/` the same way; run `npm run gen -- worker-compose` after adding one (`npm run checks` fails when the list is stale).

Vitest and Playwright projects are generated from `sections.json` (one Vitest project per section that has code, plus core, contracts, shared, scripts, server, web and every `mocks/*` package; one Playwright project per section with an `e2e/<section>/` folder, at phone 390, tablet 768 and desktop 1440). To add tests, add files in the section's folders; nothing to register. `npm run ci` runs everything when `core`, `contracts`, `shared`, `sections.json`, a root or test config, `fixtures/`, `mocks/` or `server/src/registrations.ts` change, and prints its time against the 90 s budget (3 minutes for e2e). If `check:sample` fails after you change a mock, a scenario or the database schema (or merge main that did), run `npm run build:sample` and commit `packs/sample-pack.json`. To use an installed Google Chrome instead of the downloaded Chromium, set `PRDASH_E2E_CHANNEL=chrome`. `npm run check:ac` reports every AC of every pulled spec with the tagged tests (`@AC-Fnn-x.y`) and `specs/<feature>/ac-proof.json` entries that prove it. The same file may list `deferred` ACs (with the milestone that builds them, so a missing proof is a plan, not a gap) and `measures` (a success measure with the unit, integration, check or e2e (a Playwright spec under `e2e/`) proof it stands on).

Layout: `packages/core`, `packages/contracts` and `packages/shared` are libraries; `server` is the service and worker; `web` is the UI. See [plan.md](specs/000-architecture-foundation/plan.md) for where each section goes.

You can also try the [interactive walkthrough](docs/learn/README.md) in a browser, or improve a feature's definition by commenting on its epic ([index](docs/features/README.md)); the GitHub project is the source of truth for scope.

## Sending a change

1. **Claim the issue with a draft PR.** Branch from `main`, make an empty commit `claim: #N`, push it, and open a draft PR titled `<summary> (#N)` whose body includes `Closes #N`. The lowest-numbered open PR for an issue wins. You can also comment `/claim` on the issue to hold it before you have a branch.
2. **One issue, one topic.** Keep unrelated fixes out. Open a new issue for them.
3. **Update the spec in the same PR** if you change behaviour, including the spec's status table.
4. **Run `npm run ci`** before every commit.
5. **Show it.** For anything a user can see, attach screenshots or a short recording made with the fixture data. Never use real company code, names or credentials.
6. **Fill in the PR template**, mark the PR ready, and respond to review. The maintainer adds `approved-for-ci` to run the expensive checks (`npm run perf`, visual snapshots); a pull request runs the static checks, and the unit, story and Playwright tests of the sections it touches and the sections that depend on them (every one when a shared root changes), on Linux in Chromium; a merge-train pull request (`train/*`) and main run everything, including `perf`, visual snapshots and all tests. Windows, macOS, Firefox and WebKit run by hand (`cross-browser.yml`). [Workflows](docs/practices/repo-and-ci-practices.md#7-this-repositorys-workflows). Merges are squash merges.

Don't push only to catch up with `main`. If you need to push anyway and there's a conflict, rebase onto `main` and push your branch with `--force-with-lease`.

## Rules that aren't negotiable

- The app never posts to GitHub or Azure DevOps without an explicit click.
- Secrets (PATs, keys, license keys) are never stored in the database or logs, or shown in the UI. Store a path or a keychain reference instead.
- Agent reviews never touch the user's own checkout. They run in a separate worktree with read-only tools.
- A feature works on both GitHub and Azure DevOps, or the spec says why not.
- No GPL, LGPL or AGPL code. Don't copy code from projects without a licence.

## Labels

| Label | Meaning |
|---|---|
| `type:epic`, `type:feature`, `type:task`, `type:bug` | What kind of work it is |
| `area:*` | Which part of the system: connectors, queue, focus, review, conversations, agent, settings, credentials, storage, health, ui, infra, docs |
| `agent-ready` | Spec link, acceptance criteria, scope, test plan and evidence are all there. Pick it up if it isn't also `blocked`. |
| `needs-decision` | The owner must decide something first |
| `needs-triage` | New and not yet sorted |
| `in progress` | Claimed (set by the claim bot once it exists) |
| `good first issue`, `help wanted` | Good places to start |
| `approved-for-ci` | The maintainer approved running the expensive checks |
| `blocked` | Waiting on another issue, named in the body |

Priority, size and status are fields on the project board, not labels.

## Reporting a bug or asking for a feature

Use the issue templates. Bugs need steps, what you expected, what happened, which platform (GitHub, Azure DevOps Services or Server), and the app version.
