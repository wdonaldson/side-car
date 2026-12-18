# `theming`

This section's row of the Sections table (ADR-0007; one file per section so a PR edits only its own, ADR-0025). `npm run check:sections` reads every file here and checks it against `sections.json`; `npm run docs:sections` prints the whole table.

| Tier | Section | Responsibility | Owns (data) | Epics | May depend on | Test-first scope | Proof suite | Log namespace |
|---|---|---|---|---|---|---|---|---|
| web | `theming` | Tokens, Light/Dark/System, brand packs, contrast | pack reference (a setting) | F16 | shared | pack validation, contrast | `e2e/theming` (pixel diffs) | `prdash:theming` |
