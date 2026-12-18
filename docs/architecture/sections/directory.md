# `directory`

This section's row of the Sections table (ADR-0007; one file per section so a PR edits only its own, ADR-0025). `npm run check:sections` reads every file here and checks it against `sections.json`; `npm run docs:sections` prints the whole table.

| Tier | Section | Responsibility | Owns (data) | Epics | May depend on | Test-first scope | Proof suite | Log namespace |
|---|---|---|---|---|---|---|---|---|
| 4 | `directory` | People, accounts per source, "me", teams, load | `platform_account`, `person`, `team` | F01 (US6), F02 (US6), F03, F04, F14 (owner decision 6) | sync, settings, storage, ui | identity linking | `e2e/directory` | `prdash:directory` |
