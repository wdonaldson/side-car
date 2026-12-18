# `shell`

This section's row of the Sections table (ADR-0007; one file per section so a PR edits only its own, ADR-0025). `npm run check:sections` reads every file here and checks it against `sections.json`; `npm run docs:sections` prints the whole table.

| Tier | Section | Responsibility | Owns (data) | Epics | May depend on | Test-first scope | Proof suite | Log namespace |
|---|---|---|---|---|---|---|---|---|
| web | `shell` | Frame, navigation stack, keyboard model, system states | none | F18 | ui, theming, shared | navigation stack, key routing | `e2e/shell` | `prdash:shell` |
