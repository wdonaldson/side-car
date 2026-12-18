# `conversations`

This section's row of the Sections table (ADR-0007; one file per section so a PR edits only its own, ADR-0025). `npm run check:sections` reads every file here and checks it against `sections.json`; `npm run docs:sections` prints the whole table.

| Tier | Section | Responsibility | Owns (data) | Epics | May depend on | Test-first scope | Proof suite | Log namespace |
|---|---|---|---|---|---|---|---|---|
| 4 | `conversations` | Threads, whose-turn, replies waiting on me | derived thread state | F07 | sync, directory, facts, storage, ui | whose-turn | `e2e/conversations` | `prdash:conversations` |
