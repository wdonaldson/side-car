# `workspace`

This section's row of the Sections table (ADR-0007; one file per section so a PR edits only its own, ADR-0025). `npm run check:sections` reads every file here and checks it against `sections.json`; `npm run docs:sections` prints the whole table.

| Tier | Section | Responsibility | Owns (data) | Epics | May depend on | Test-first scope | Proof suite | Log namespace |
|---|---|---|---|---|---|---|---|---|
| 2 | `workspace` | Clone discovery, PR refs, detached worktrees, range-diff, cleanup | `clone`, `worktree` | F09, F06 | credentials, settings, storage | path checks, cleanup policy | integration (real git) | `prdash:workspace` |
