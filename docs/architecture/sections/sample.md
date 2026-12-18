# `sample`

This section's row of the Sections table (ADR-0007; one file per section so a PR edits only its own, ADR-0025). `npm run check:sections` reads every file here and checks it against `sections.json`; `npm run docs:sections` prints the whole table.

| Tier | Section | Responsibility | Owns (data) | Epics | May depend on | Test-first scope | Proof suite | Log namespace |
|---|---|---|---|---|---|---|---|---|
| 7 | `sample` | Sample data: an in-memory world seeded from a pack of made-up PRs, served read-only under `/sample` | none (a committed pack; nothing written) | F18 | storage | pack allow-list, whole-week rebase, GET-only, never real | `e2e/sample` | `prdash:sample` |
