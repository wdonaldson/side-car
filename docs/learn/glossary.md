# Glossary: one name for each thing

The same action has the same name on every screen, and the same place has the same name. Screens take these words from `packages/shared/src/names.ts`; a test keeps this page and that file in step.

| Say | Where | Never say |
|---|---|---|
| **Review** | Going into a review, from any list, card or row. What is new about it goes in a chip ("3 new commits", "AI findings"), not in the label. | Review now, Open, Review with findings, Review diff and comments, Open review |
| **Open in <platform>** (Open in GitHub, Open in Azure DevOps) | Leaving the app for the pull request's own page. It is a link that opens a new tab, always at the right end of the screen's header row. In a dense row it is the icon alone, with the same name as its tooltip and accessible name. | "Open" on its own (that reads as going into a review); the long form beside a compact row; two on one screen |
| **Critical** | The most urgent section of Focus. | Immediate action |
| **Snooze** | Hiding an item for a while, with an Undo. | 1h, Later |
| **Full queue** | The list of every pull request, as the tab and as the place Back returns to ("Back to Full queue"). | Queue (alone), "← Queue" |
| **PR Review Dash** | The product, in the title bar, About and the docs. | Review Queue |
| **GitHub**, **Azure DevOps** | The two platforms, in full, wherever they are named. | GH, ADO, AzDO |

Counts agree with their noun: "1 thread", "2 threads", "1 reply", "3 replies".

The reasons behind these choices are findings UX-23, UX-24 and UX-37 in the [walkthrough review](../reviews/2026-12-ux-walkthrough.md).
