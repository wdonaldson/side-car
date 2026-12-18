# `ranking`

This section's row of the Sections table (ADR-0007; one file per section so a PR edits only its own, ADR-0025). `npm run check:sections` reads every file here and checks it against `sections.json`; `npm run docs:sections` prints the whole table.

| Tier | Section | Responsibility | Owns (data) | Epics | May depend on | Test-first scope | Proof suite | Log namespace |
|---|---|---|---|---|---|---|---|---|
| 6 | `ranking` | Signals, score and "why", views and groups, search; the Full queue screen | derived scores (computed on read, no table), `search_doc` (derived FTS5 index) | F02, F08 | connectors, sync, facts, conversations, agent-runner, metrics, directory, criteria, settings, ui | signals, AI raise-only clamp | `e2e/ranking` | `prdash:ranking` |
