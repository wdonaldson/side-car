# `ui`

This section's row of the Sections table (ADR-0007; one file per section so a PR edits only its own, ADR-0025). `npm run check:sections` reads every file here and checks it against `sections.json`; `npm run docs:sections` prints the whole table.

| Tier | Section | Responsibility | Owns (data) | Epics | May depend on | Test-first scope | Proof suite | Log namespace |
|---|---|---|---|---|---|---|---|---|
| web | `ui` | The interface primitives: Button, Tag, Tooltip, Popover, Menu, Sheet, ConfirmDialog, CardList, SplitView, states, icons and the layout hooks, with their stories | none | F00 | (nothing: it imports neither the shell, the theme nor a section) | focus order, resizing math, placement | `e2e/ui` | `prdash:ui` |
