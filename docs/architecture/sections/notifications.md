# `notifications`

This section's row of the Sections table (ADR-0007; one file per section so a PR edits only its own, ADR-0025). `npm run check:sections` reads every file here and checks it against `sections.json`; `npm run docs:sections` prints the whole table.

| Tier | Section | Responsibility | Owns (data) | Epics | May depend on | Test-first scope | Proof suite | Log namespace |
|---|---|---|---|---|---|---|---|---|
| 7 | `notifications` | Digest, opt-in alerts, quiet hours, nudge eligibility | `notification_log`, `nudge_log` | F15 | focus, actions, settings, storage, activity | once per event, nudge eligibility | `e2e/notifications` | `prdash:notifications` |
