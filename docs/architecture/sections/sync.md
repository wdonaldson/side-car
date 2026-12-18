# `sync`

This section's row of the Sections table (ADR-0007; one file per section so a PR edits only its own, ADR-0025). `npm run check:sections` reads every file here and checks it against `sections.json`; `npm run docs:sections` prints the whole table.

| Tier | Section | Responsibility | Owns (data) | Epics | May depend on | Test-first scope | Proof suite | Log namespace |
|---|---|---|---|---|---|---|---|---|
| 3 | `sync` | Polling, budgets, offline cache, normalization, change events | PR cache, `sync_cursor`, `rate_budget` | F01 | connectors, credentials, settings, storage, ui | dedupe, ordering, replay, budgets | `e2e/sync` | `prdash:sync` |
