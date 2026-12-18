# Features

**The GitHub project is the source of truth for scope and outstanding work.** Each feature is an epic issue whose body is its definition: problem, user stories, walkthrough visuals, behaviour, Given/When/Then acceptance criteria with stable IDs (`AC-F03-1.2`), edge cases, platform notes and success measures. Its sub-issues are the work still to do. See them on the [project board](https://github.com/users/wdonaldson/projects/1).

Code is built through [spec-kit](https://github.com/github/spec-kit): `/speckit-github-pull <epic>` copies a feature into `specs/<NNN-feature>/` for planning and implementation, and `/speckit-github-sync` closes the loop back to GitHub. The [development model](../development-model.md#from-epic-to-code-spec-kit) has the whole flow; the [constitution](../../.specify/memory/constitution.md) has the rules.

| ID | Feature (epic) | Milestones | Visuals | Execution spec |
|---|---|---|---|---|
| F00 | [Architecture foundation](https://github.com/wdonaldson/side-car/issues/101) | M0 | — | `specs/000-…` once pulled |
| F01 | [Sources and sync](https://github.com/wdonaldson/side-car/issues/2) | M1 | [visuals](../visuals/F01-sources-and-sync/) | [`specs/001-sources-and-sync/`](../../specs/001-sources-and-sync/) |
| F02 | [Full queue and ranking](https://github.com/wdonaldson/side-car/issues/3) | M1 | [visuals](../visuals/F02-full-queue-and-ranking/) | [`specs/002-full-queue-and-ranking/`](../../specs/002-full-queue-and-ranking/) |
| F03 | [Focus](https://github.com/wdonaldson/side-car/issues/4) | M1, Phase 2 | [visuals](../visuals/F03-focus/) | `specs/003-…` once pulled |
| F04 | [Provenance and ownership](https://github.com/wdonaldson/side-car/issues/5) | M1 | [visuals](../visuals/F04-provenance-and-ownership/) | `specs/004-…` once pulled |
| F05 | [Merge readiness and PR actions](https://github.com/wdonaldson/side-car/issues/6) | M1, M2 | [visuals](../visuals/F05-merge-readiness-and-actions/) | [`specs/005-merge-readiness-and-pr-actions/`](../../specs/005-merge-readiness-and-pr-actions/) |
| F06 | [In-app review](https://github.com/wdonaldson/side-car/issues/7) | M2 | [visuals](../visuals/F06-in-app-review/) | `specs/006-…` once pulled |
| F07 | [Conversations](https://github.com/wdonaldson/side-car/issues/8) | M2 | [visuals](../visuals/F07-conversations/) | `specs/007-…` once pulled |
| F08 | [Grouping and bulk actions](https://github.com/wdonaldson/side-car/issues/9) | M4 | [visuals](../visuals/F08-bulk-actions/) | `specs/008-…` once pulled |
| F09 | [Agentic review](https://github.com/wdonaldson/side-car/issues/10) | Phase 2, M4 | [visuals](../visuals/F09-agentic-review/) | `specs/009-…` once pulled |
| F10 | [Auto-detect and auto-review rules](https://github.com/wdonaldson/side-car/issues/11) | Phase 2 | [visuals](../visuals/F10-auto-review-rules/) | `specs/010-…` once pulled |
| F11 | [Settings and scoped overrides](https://github.com/wdonaldson/side-car/issues/12) | M1, M4 | [visuals](../visuals/F11-settings-and-scopes/) | `specs/011-…` once pulled |
| F12 | [Credentials](https://github.com/wdonaldson/side-car/issues/13) | M1, M4 | [visuals](../visuals/F12-credentials/) | `specs/012-…` once pulled |
| F13 | [Local storage and local service](https://github.com/wdonaldson/side-car/issues/14) | M1 | [visuals](../visuals/F13-local-storage/) | `specs/013-…` once pulled |
| F14 | [Team health and pilot](https://github.com/wdonaldson/side-car/issues/15) | Phase 2 | [visuals](../visuals/F14-team-health/) | `specs/014-…` once pulled |
| F15 | [Notifications, nudges and digest](https://github.com/wdonaldson/side-car/issues/16) | Phase 2 | [visuals](../visuals/F15-notifications/) | `specs/015-…` once pulled |
| F16 | [Theming and brand packs](https://github.com/wdonaldson/side-car/issues/113) | M1, M2, M4 | [visuals](../visuals/F16-theming/) | `specs/016-…` once pulled |
| F17 | [Configurable views and criteria](https://github.com/wdonaldson/side-car/issues/118) | M1, M2, M4 | [visuals](../visuals/F17-criteria/) | `specs/017-…` once pulled |
| F18 | [App shell: navigation, keyboard and accessibility](https://github.com/wdonaldson/side-car/issues/123) | M1, M2 | [visuals](../visuals/F18-app-shell/) | [`specs/018-app-shell-navigation-keyboard-and-access/`](../../specs/018-app-shell-navigation-keyboard-and-access/) |

F00 comes first: no feature work starts until its architecture decisions are accepted.

## Changing a feature

- **Scope** (what it does, its acceptance criteria): edit the epic. Raise it on the epic with `needs-decision` if you are not the owner. Acceptance-criterion IDs are never reused for a different meaning; retire an ID rather than repurpose it.
- **Visuals**: change the walkthrough (`docs/learn/review-queue.html`), list the shot in `docs/visuals/<Fnn-feature>/shots.tsv`, and run `scripts/shoot-visuals.sh docs/visuals/<Fnn-feature>`.
- **How it is built**: in `specs/<NNN-feature>/` (plan, tasks), in the PR that builds it.

Until December 2026 the specs lived here as `Fnn-*.md` files; git history has them.
