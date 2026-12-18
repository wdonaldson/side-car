# `review`

This section's row of the Sections table (ADR-0007; one file per section so a PR edits only its own, ADR-0025). `npm run check:sections` reads every file here and checks it against `sections.json`; `npm run docs:sections` prints the whole table.

| Tier | Section | Responsibility | Owns (data) | Epics | May depend on | Test-first scope | Proof suite | Log namespace |
|---|---|---|---|---|---|---|---|---|
| 5 | `review` | Diff assembly, viewed marks, since my last review, drafts, approval policy | `viewed_mark`, `review_mark`, `draft` | F06, F05 | workspace, connectors (read), facts, agent-runner, settings, storage, ui | approve unlock, viewed reset | `e2e/review` | `prdash:review` |
