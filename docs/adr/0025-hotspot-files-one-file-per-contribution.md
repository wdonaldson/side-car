# 0025: Files every PR edits become one file per contribution

- Status: **Accepted** (product owner, 2026-12-18, instruction on the F00 epic [#101](https://github.com/wdonaldson/side-car/issues/101))
- Date: 2026-12-18
- Deciders: product owner
- Extends [ADR-0013](0013-extension-registry-and-versioning.md) (built-in extensions in one registry file); amends it for the files that grow with every feature

## Context

Agents build features in parallel and a human merges every PR. Counting the commits that touched each file on `main` over three days, the most-changed files were not code: the `tasks.md` files (86, 55 and 45 commits for F01, F02 and F00), `package.json` (34), `docs/architecture.md` (32), `packages/shared/src/api.ts` (30), `server/src/service-handlers.ts` (24). Each is a list or a long file that every feature adds a line to, so two PRs that add different lines to the same place conflict, and each conflict costs a merge, a full `npm run ci` and a push, ahead of the next PR in the train.

## Decision

- **One file per contribution.** A thing a feature adds (a task's tick, a section's handlers, a section's API types, a section's architecture notes, a fact provider, a criterion, a check script) lives in a file of its own. The shared file is generated from them, or discovers them, and a PR edits only its own file.
- **Discovered or generated, never a hand-edited list.** A folder glob, or an index a script generates, and a check (in `npm run ci`) that fails when the generated file is stale or a contribution is not found. The check's message names the fix.
- **A published format does not change.** `packs/builtin.json` stays the one pack file the product reads; it is assembled from one file per criterion. `packages/shared/src/api.ts` keeps exporting every name it does. No contract or API change (decision D8); the same tests pass.
- **Tasks stay one line each, kept apart.** A `tasks.md` line is still what `check:speckit` and the spec-kit sync read. A blank line stands between every two task lines (`npm run check:tasks-layout`), so two PRs that change neighbouring tasks do not touch and git merges them. A PR edits only its own task line; `CONTRIBUTING.md` says so.
- **Order of the work.** The task lists first (the most-changed files), then the service's wiring, the shared API module, the architecture page, the `package.json` scripts, the fact-provider list, the built-in pack and the sample pack. One small PR for each, from `main` (F00 T082 to T089).

## Consequences

- Two agents adding a feature in parallel stop conflicting on the shared list, and a train of PRs merges without a re-merge of `main` into each.
- A new contribution is a new file in the right folder; forgetting the registration is not possible because there is none to forget, and a check says so when the discovery cannot find it.
- Reading "all the handlers" or "all the checks" needs the generated index or a glob, not one file; the generated file is committed where the product needs it without a build step and is checked to be current.
- A one-time cost: every open PR that touches a `tasks.md` or another moved file merges `main` once.

## Alternatives considered

| Option | Against |
|---|---|
| Fewer agents in parallel | Slower by the same factor; the conflicts come from where work is recorded, not from the number of agents |
| A merge queue or rebase bot | Retries a conflicting merge; it cannot resolve two edits to the same line |
| Union merge driver (`merge=union`) for lists | Silently keeps both sides of a conflict, including a tick one side reverted; hides real disagreement |
| Leave the lists, merge faster | Every PR still pays a re-merge and a full ci run for a conflict that carries no information |
