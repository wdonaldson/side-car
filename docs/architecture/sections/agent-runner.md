# `agent-runner`

This section's row of the Sections table (ADR-0007; one file per section so a PR edits only its own, ADR-0025). `npm run check:sections` reads every file here and checks it against `sections.json`; `npm run docs:sections` prints the whole table.

| Tier | Section | Responsibility | Owns (data) | Epics | May depend on | Test-first scope | Proof suite | Log namespace |
|---|---|---|---|---|---|---|---|---|
| 5 | `agent-runner` | Engines, sandbox, canary, queue admission, cost ledger, findings, auto-review triggers | `review_run`, `finding`, `cost_ledger`, `prompt_preset` | F09, F10 | workspace, facts, criteria, settings, credentials, activity, storage | estimates, caps, reservations, parsing, trigger matching | `e2e/agent-runner` | `prdash:agent-runner` |
