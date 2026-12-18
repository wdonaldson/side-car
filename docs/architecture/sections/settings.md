# `settings`

This section's row of the Sections table (ADR-0007; one file per section so a PR edits only its own, ADR-0025). `npm run check:sections` reads every file here and checks it against `sections.json`; `npm run docs:sections` prints the whole table.

| Tier | Section | Responsibility | Owns (data) | Epics | May depend on | Test-first scope | Proof suite | Log namespace |
|---|---|---|---|---|---|---|---|---|
| 1 | `settings` | Key registry, scope tree, resolver, overrides, export | `setting_override` | F11 | storage | resolver (property tests), `min` combine | `e2e/settings` | `prdash:settings` |
