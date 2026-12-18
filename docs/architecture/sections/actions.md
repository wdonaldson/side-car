# `actions`

This section's row of the Sections table (ADR-0007; one file per section so a PR edits only its own, ADR-0025). `npm run check:sections` reads every file here and checks it against `sections.json`; `npm run docs:sections` prints the whole table.

| Tier | Section | Responsibility | Owns (data) | Epics | May depend on | Test-first scope | Proof suite | Log namespace |
|---|---|---|---|---|---|---|---|---|
| 6 | `actions` | **The only write path**: action ids, confirmations, PR actions, bulk | `action`, `action_batch`, `action_result` | F05, F08, posts for F03, F04, F07, F15 | connectors (write), review, facts, directory, settings, activity, storage, ui | eligibility, cap of 5, stale head | `e2e/actions` | `prdash:actions` |
