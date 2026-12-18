# `focus`

This section's row of the Sections table (ADR-0007; one file per section so a PR edits only its own, ADR-0025). `npm run check:sections` reads every file here and checks it against `sections.json`; `npm run docs:sections` prints the whole table.

| Tier | Section | Responsibility | Owns (data) | Epics | May depend on | Test-first scope | Proof suite | Log namespace |
|---|---|---|---|---|---|---|---|---|
| 6 | `focus` | Focus reasons, Critical, snooze, hide, Not me, away | `snooze`, `hide`, `follow_up`, `away_state`, `away_route` | F03 | ranking, review, conversations, facts, credentials, criteria, settings, storage, ui | reasons, urgency order, snooze wake | `e2e/focus` | `prdash:focus` |
