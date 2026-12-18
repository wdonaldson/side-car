# `criteria`

This section's row of the Sections table (ADR-0007; one file per section so a PR edits only its own, ADR-0025). `npm run check:sections` reads every file here and checks it against `sections.json`; `npm run docs:sections` prints the whole table.

| Tier | Section | Responsibility | Owns (data) | Epics | May depend on | Test-first scope | Proof suite | Log namespace |
|---|---|---|---|---|---|---|---|---|
| 1 | `criteria` | Criteria engine: facts catalogue, validator, evaluator, explanations, packs | criteria (a settings collection, `criteria.items`), `criterion_version`, `criterion_seen` | F17 | settings, storage, ui | operators, three-valued logic, floors, strata | `e2e/criteria` | `prdash:criteria` |
