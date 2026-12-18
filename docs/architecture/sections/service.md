# `service`

This section's row of the Sections table (ADR-0007; one file per section so a PR edits only its own, ADR-0025). `npm run check:sections` reads every file here and checks it against `sections.json`; `npm run docs:sections` prints the whole table.

| Tier | Section | Responsibility | Owns (data) | Epics | May depend on | Test-first scope | Proof suite | Log namespace |
|---|---|---|---|---|---|---|---|---|
| 7 | `service` | Loopback server, token, Host/Origin, routes, version, diagnostics bundle | launch token (file, not DB) | F13, F00 | every section (composition) | token, Host and Origin checks | `e2e/service` | `prdash:service` |
