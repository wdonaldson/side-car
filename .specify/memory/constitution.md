# PR Review Dash Constitution

PR Review Dash is a local-first app that makes reviewing pull requests from GitHub and Azure DevOps faster, without making reviews shallower. These principles bind every spec, plan, task and PR. `/speckit-plan` checks each plan against them ("Constitution Check"), and `/speckit-analyze` reports any violation as CRITICAL.

## Core Principles

### I. An approval means a person read the change (NON-NEGOTIABLE)

- Approve unlocks only after every changed file has been viewed, at every risk tier. No approve from a list, a card or a notification.
- Never on your own PR, and never by the accountable owner of an agent PR they directed.
- Bulk approve is deliberately narrow: human-authored, low risk, every file viewed, checks green, no open AI findings, the content check passed, at most 5 per batch.
- An approval records the head commit it was given on.

**Why:** the tool exists to make review faster. If it makes rubber-stamping easier, it makes quality worse at higher volume.

### II. AI is advisory (NON-NEGOTIABLE)

- Every PR shows exactly one explicit AI state: findings, no findings, not run, queued, reviewing, or skipped with its reason. Never "AI clean".
- AI output may raise a PR's priority or raise it to Focus. It never lowers a risk tier, never makes a PR eligible for the fast path or bulk approve, and never relaxes an approval rule.
- Findings are labelled as suggestions that may be wrong, take private feedback, and show their acted-on rate. That rate is a measurement, never a target.

### III. GitHub holds the scope; every loop closes there (NON-NEGOTIABLE)

- The **GitHub project is the source of truth for scope and outstanding work.** A feature is an epic. Its body is the feature definition: problem, user stories, walkthrough visuals, Given/When/Then acceptance criteria with stable IDs (`AC-F03-1.2`), and success measures. Its slices are sub-issues.
- **Code is built through spec-kit.** A feature enters `specs/` only through `/speckit-github-pull <epic>`, then `clarify → plan → tasks → implement → converge`.
- **The loop closes in GitHub.** Every task in `tasks.md` is a sub-issue (`/speckit-github-sync`). A task is done when the PR that says `Closes #N` merges. Bugs found at any stage are filed as `type:bug` issues under the epic. Remaining work from converge becomes sub-issues. Nothing outstanding lives only in a file.
- **Scope changes start in GitHub.** A spec may not add, drop or reword an acceptance criterion the epic doesn't have. Raise it on the epic (`needs-decision`); the owner edits the epic; then re-pull.
- The epic's Execution block and the board's Status show where every feature stands.
- **The board is for the core build.** The GitHub project tracks epics and the tasks that deliver their acceptance criteria. Smaller items (flaky tests, chores, research, process changes) are repository issues and stay off the board.
- **Paused work is closed out, not dropped.** Finish or merge the piece in hand, converge, file the gaps, and record in `tasks.md` ("Paused") and the epic's Execution block what works, what is built but unused, and what comes next.

### IV. Nothing posts without a click

Nothing the app or its agents produce is posted to GitHub or Azure DevOps automatically. Every public action (vote, comment, merge, reviewer change, nudge, posted finding) needs an explicit user action, and votes, merges and reviewer changes confirm first: what happens, who sees it, whether it can be undone.

### V. Safe by construction

- Secrets never enter the database, logs, prompts, exports or the UI: store file paths or OS-keychain references only.
- The user's checkout is untouchable. Agent reviews run only in detached worktrees, with read-only tools, no network and repo-supplied agent configuration ignored.
- PR content is hostile input. Titles, descriptions, diffs and comments can carry prompt injection; they never widen tools, change settings or trigger a post.
- The local server binds to loopback only, with a per-launch token and Host and Origin checks.

### VI. Both platforms or it isn't done

A user-facing capability works on GitHub and Azure DevOps, or the spec says why not and the UI says so. Both connectors pass one contract test suite.

### VII. Built to grow

- The architecture is set by the **F00 Architecture foundation** feature before feature work starts, and changed only by an ADR.
- Growth happens at named **extension points** behind versioned contracts: source connectors, review engines, **fact providers** and **criteria operators** (the vocabulary of the criteria engine), ranking signals, Focus reasons, notification channels, settings keys, and themes and brand packs. Views, urgency criteria and auto-review rules are **data**: criteria over facts, edited in Settings, versioned, and resolved through the scope cascade ([ADR-0014](../../docs/adr/0014-criteria-engine.md)); safety floors stay in code. A new platform, engine, fact or rule is a new implementation or a new criterion, not a change across the codebase.
- UI styling comes only from semantic design tokens, so a theme or a client's brand pack changes the look without touching components. No theme may change what a status colour means.
- Settings resolve through the scope cascade (Global → source → org/project → repo); nothing reads a raw setting.
- Storage changes are numbered migrations with a backup first. The schema is versioned from the start. Internal code contracts keep reviewed baselines, and need version bumps from v0.1 on ([ADR-0013](../../docs/adr/0013-extension-registry-and-versioning.md)).

### VIII. Calm by default

The team's attention is the scarce resource. Defaults are the quietest useful option: a daily digest instead of real-time alerts, Critical kept small and static (no rotation or animation), no individual rankings, review load shown at team level only. Every new signal must say what it replaces or why it is worth the attention.

**Dense, not wordy.** Screens are for scanning. No standing explanatory text: a section is a title and a count; a reason, ownership or state is a tag or an icon whose tooltip (and popover on touch) gives the detail. Don't repeat what the active filter already says. Explanation lives in tooltips, the `?` overlay and the docs.

### IX. Evidence over assertion

- Every acceptance criterion is provable by a test or a captured screenshot.
- Every user-visible feature has visuals from the walkthrough in its epic (`docs/visuals/<Fnn-feature>/`, re-taken with `scripts/shoot-visuals.sh`), and real screenshots from fixture data once built. Never real customer code or names.
- The spec moves with the code: a PR that changes behaviour updates `spec.md` in the same PR. A PR that changes scope updates the epic first.
- `npm run ci` passes before every commit.

### X. Proven by section

- The app is divided into **sections** (connectors, sync, ranking and Focus, review, agent runner, settings, and so on; the list lives in `docs/architecture.md`). Each section owns its code, its tests, its end-to-end suite and its log namespace.
- **Test-first where it pays.** A section's logic (rules, eligibility, ranking, resolvers, whose-turn, cost estimates, event handling) is written test-first: a failing test, then the code. UI layout is tested alongside, not first.
- **Work is proven end to end.** Each section has a Playwright suite against the mock platforms. Every acceptance criterion has a **tagged proof** with its ID (`@AC-F03-1.2`): a Playwright test by default, or a `unit`, `integration` or `check` proof when the AC has no screen and `ac-proof.json` declares it. A PR is proven when its sections' proofs pass and its screenshots are attached.
- **Fast by design.** A PR runs the unit and e2e tests of the sections it touches. The full suite runs on `main` and before a release. A rule that makes the gate slow gets fixed, not skipped.

### XI. Transparent by default

- Logs are structured and **namespaced** by section and component (`prdash:<section>:<component>`), with correlation ids for each request, sync cycle and agent run. Secrets are redacted by the logger itself, with a test.
- Users can see what the app did and why: an in-app **Activity** log of syncs, agent runs (rule, model, duration, cost) and every post with the click that caused it.

### XII. Every screen, every device

- The UI is fluid and responsive from a 360 px phone to a wide monitor. Full review on a phone is out of scope until there is a secure way to connect one: the server accepts connections from its own machine only (V). The responsive layout is a foundation, not a polish pass: it is built into the layout system and tokens from the first screen.
- Layout comes from shared fluid primitives (grid and flex, `clamp()` type and spacing tokens, container queries); no fixed column widths and no horizontal page scroll.
- Every acceptance criterion with a screen is proven at phone, tablet and desktop viewports, in Chromium. Firefox, WebKit and other operating systems are proven in the cross-browser pass (#442), due at about 90% of the feature build; until then a defect found there is filed with the `cross-browser` label. Touch targets are at least 44 px on touch layouts.

## Constraints

- **Phase 1 is a standalone tool.** Each developer installs and runs their own copy on their own machine, with their own credentials, clones and AI engine. No hosted component, shared server, service account or central database is in scope. Anything that seems to need one (for example team-wide metrics) works from each user's own data, with an export file to combine views. A hosted mode may come later: F00 names the seam where it would attach, and nothing is built for it now.
- Local-first: one SQLite file, a loopback server, the user's own credentials and clones.
- **No telemetry.** Nothing about users or their repositories is collected. Code and PR content go only to the platforms and the AI engine the user configured ([ADR-0021](../../docs/adr/0021-no-telemetry.md)).
- **Built against mocks.** Features are developed and proven against mock GitHub and Azure DevOps servers and a mock review engine, with the same app code that runs live; components are built in Storybook ([ADR-0022](../../docs/adr/0022-mock-platforms-engine-and-storybook.md)).
- **Stack: Node** (TypeScript) for the service, the worker and the UI ([ADR-0001](../../docs/adr/0001-tech-stack.md)). **PM2** runs the local service and the background worker for auto-reviews, restarts them on failure, and keeps their logs; its config is in the repo.
- "CI" in this repo means checks on this repository's own pull requests (GitHub Actions for contributors). It is not part of the product, and `npm run ci` runs the same gate locally.
- Work happens in small PRs: one issue, one topic, one PR, titled `<summary> (#N)`.
- Repository-level practices (branch protection, CODEOWNERS, size budgets, CI gates) are in `docs/practices/repo-and-ci-practices.md`.

## Governance

- This constitution overrides other process docs. `AGENTS.md` hard rules mirror it; if they disagree, this file wins and `AGENTS.md` is fixed in the same PR.
- Amendments: a PR labelled `constitution` that changes this file, explains why, updates dependent templates and docs, and is approved by the owner. Versioning is semantic: MAJOR removes or redefines a principle, MINOR adds one or materially expands it, PATCH clarifies wording.
- Every plan's Constitution Check lists the principles it touches. A justified exception goes in the plan's Complexity Tracking table and needs the owner's approval on the PR.

**Version**: 1.7.0 | **Ratified**: 2026-12-16 | **Last Amended**: 2026-12-17 (1.1.0: phase 1 is a standalone local tool; 1.2.0: proven by section, transparent by default, Node and PM2; 1.3.0: every screen, every device; 1.3.1: dense, not wordy; 1.4.0: no telemetry, built against mocks; 1.5.0: criteria as data with fact providers and operators as extension points (VII), tagged proof per AC (X); 1.6.0: three browser engines (XII); 1.7.0: the board is for the core build and paused work is closed out (III), contract versions from v0.1 (VII), Chromium until the cross-browser pass and no full review on a phone yet (XII))
