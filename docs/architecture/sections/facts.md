# `facts`

This section's row of the Sections table (ADR-0007; one file per section so a PR edits only its own, ADR-0025). `npm run check:sections` reads every file here and checks it against `sections.json`; `npm run docs:sections` prints the whole table.

| Tier | Section | Responsibility | Owns (data) | Epics | May depend on | Test-first scope | Proof suite | Log namespace |
|---|---|---|---|---|---|---|---|---|
| 4 | `facts` | Snapshot builder: provenance, risk, ownership, readiness, content check | `pr_facts` (derived) | F04, F05, F08, F02, F03 (ownership matching) | sync, directory, criteria, settings, storage, ui | CODEOWNERS/path-policy matching, file kinds | `e2e/facts` | `prdash:facts` |
