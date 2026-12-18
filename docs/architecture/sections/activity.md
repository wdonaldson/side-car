# `activity`

This section's row of the Sections table (ADR-0007; one file per section so a PR edits only its own, ADR-0025). `npm run check:sections` reads every file here and checks it against `sections.json`; `npm run docs:sections` prints the whole table.

| Tier | Section | Responsibility | Owns (data) | Epics | May depend on | Test-first scope | Proof suite | Log namespace |
|---|---|---|---|---|---|---|---|---|
| 1 | `activity` | What the app did and why; the Activity view; the History read model (closed PRs the user took part in, from the interaction record, kept for a retention period) | `activity_entry`, `closed_pr`, `pr_interaction` | F00-8.5, F02 (US7), F13 (US4; owner decision 9) | storage, ui | entry rendering, no-secret rule | `e2e/activity` | `prdash:activity` |
