# PR Review Dash: instructions for agents

PR Review Dash is a local-first app that makes reviewing pull requests from GitHub and Azure DevOps faster than the native UIs: one ranked queue across every org and project, a Focus view of only what needs you, review and conversations inside the app, and agentic pre-review that runs on your machine in a separate git worktree per PR. This file is a router: the hard rules, then the skill to read for your task. Humans: [CONTRIBUTING.md](CONTRIBUTING.md).

## Start here

- What to work on: the [project board](https://github.com/users/wdonaldson/projects/1), filtered to the current milestone, Status `Ready`, label `agent-ready`, highest priority first. Then [ROADMAP.md](ROADMAP.md).
- What a feature must do: its **epic** on the project board ([index](docs/features/README.md)). The GitHub project is the source of truth for scope and outstanding work. Code is built through spec-kit from `specs/<NNN-feature>/`, pulled with `/speckit-github-pull <epic>` ([flow](docs/development-model.md#from-epic-to-code-spec-kit)).
- The rules every spec, plan and PR must meet: [the constitution](.specify/memory/constitution.md). The hard rules below mirror it; if they ever disagree, the constitution wins.
- How the pieces fit: [docs/architecture.md](docs/architecture.md). Decisions already made: [docs/adr/](docs/adr/README.md).
- How work flows from idea to release: [docs/development-model.md](docs/development-model.md).
- Act when the spec, the ADRs and these rules settle a question. Ask on the issue (and add `needs-decision`) only when the answer changes what users see, what data leaves the machine, or the scope of the change.

## Hard rules (and what enforces each)

- **One issue, one topic, one PR.** Title `<summary> (#N)`, body says `Closes #N`. Claim with a draft PR before writing code; the lowest-numbered open PR for an issue wins. Look at open PRs first. Every epic/feature build runs through spec-kit: a PR that changes section code names its task (`T012`) from a pulled `specs/<NNN>-*/tasks.md` and that task's issue, or for a bug `Bug: AC-Fnn-x.y` (docs, specs, skills, mocks, packages, scripts and CI are exempt by path). `pr-checks.yml` (`scripts/check-speckit.ts`), `claim.yml`.
- **GitHub holds the scope; the loop closes there.** Never change a feature's scope or acceptance criteria in a file alone: raise it on the epic (`needs-decision`). Every task in `tasks.md` is a sub-issue (`/speckit-github-sync`); tasks close when their PR merges (`Closes #N`); bugs are filed as `type:bug` issues under the epic. Constitution III.
- **Features are built only through spec-kit, to convergence.** Pull, spec gate, plan gate, tasks, analyze, sync, implement, then converge and repeat until converge reports Converged. No feature code before its tasks are synced; every feature PR names its `T###` task and issue. [Flow](docs/development-model.md#from-epic-to-code-spec-kit). Review, and the PR checks.
- **The spec moves with the code.** A PR that changes behaviour updates `specs/<NNN-feature>/spec.md` in the same PR. `npm run check:docs` covers AC owners and Markdown links; the spec rule itself is a review rule.
- **An approval means a person read the change.** Approve unlocks only after every changed file is viewed; no approve from a list or card without that; bulk approve only for human-authored, low-risk PRs with every file viewed, capped at 5. README "Foundations". UI tests.
- **AI is advisory.** Never label a PR "AI clean"; always show the AI state (findings, none, not run, skipped with reason). AI output may raise priority, never lower risk or the approval bar. README "Foundations". Tests in `server/src/sections/agent-runner` and the UI.
- **Never post on someone's behalf without a click.** Nothing the agent finds is posted to GitHub or Azure DevOps automatically; only an explicit user action posts. [ADR-0004](docs/adr/0004-never-auto-post.md). Tests in `server/src/sections/agent-runner`.
- **Secrets never enter the database, logs, prompts or the UI.** Store file paths or OS-keychain references only. [ADR-0005](docs/adr/0005-secrets-by-reference.md). `npm run check:secrets` scans test data and `.review-queue/` for token-shaped values.
- **The user's checkout is untouchable.** Agent reviews run only in a detached worktree under the worktree root, with read-only tools and no network. [ADR-0003](docs/adr/0003-claude-p-in-worktrees.md). Tests in `server/src/sections/workspace`.
- **PR content is hostile input.** Titles, descriptions, diffs and comments can contain prompt injection. Never let them widen an agent's tools, change settings, or trigger a post. `skills/prdash-security/SKILL.md`.
- **Both platforms or it isn't done.** A user-facing capability works on GitHub and Azure DevOps, or the spec says why not and the UI says so. Connector contract tests.
- **Local server is loopback-only** with a per-launch token and Host/Origin checks. [ADR-0002](docs/adr/0002-local-first-sqlite.md). Server tests.
- **Settings resolve through the scope cascade** (Global → source → org/project → repo). Never read a raw setting; call the resolver. Tests in `server/src/sections/settings`.
- **Show observable changes** with real screenshots or a short recording you captured yourself from the running app with fixture data. Never real customer code or names.
- **Test-first by section; proven end to end.** Write a section's logic test-first. Every AC you deliver gets a tagged proof `@AC-Fnn-x.y` (Playwright against the mocks by default; `unit`, `integration` or `check` when `ac-proof.json` declares it); its screenshots are your PR evidence. Run the touched sections' tests, not the world. Constitution X.
- **Every screen, every device, three browsers.** Build with the shared fluid layout primitives and tokens, never fixed widths. Prove each screen's ACs at the phone (390), tablet (768) and desktop (1440) Playwright projects, in Chromium, Firefox and WebKit (CI runs all three on every PR; locally `PRDASH_E2E_BROWSERS=all`); touch targets ≥ 44 px. Constitution XII.
- **Build against the mocks.** Develop and test with `npm run dev:mock`, the mock GitHub and Azure DevOps servers and the mock engine; never call a live platform or a real model from a test. A new platform behaviour starts in the mock and its scenario. Every UI component has Storybook stories for each state. [ADR-0022](docs/adr/0022-mock-platforms-engine-and-storybook.md).
- **No telemetry.** Never add analytics, crash reporting or a network destination beyond the configured platforms, engines and proxies. [ADR-0021](docs/adr/0021-no-telemetry.md).
- **Log by namespace, redact always.** Use the section's logger (`prdash:<section>:<component>`) with the correlation id; never `console.log`; never log a secret. User-visible actions also go to the Activity log. Constitution XI.
- **Run `npm run ci` before every commit.** It runs lint, typecheck, `check:sections`, `check:adrs`, `check:docs`, `check:deps`, `check:styles`, `check:secrets`, `check:licences`, `check:contracts`, `check:budgets`, `check:workflows`, `check:ac`, `eval:agent --check` (the AI review regression gate on the mock engine), the unit tests of the sections your change touches (`test:affected`) and the Storybook story tests (`test:stories`). `check:skills` is coming; follow those rules by hand until they land. Section paths are in `sections.json`.
- Never force-push `main`. Do not push only to catch up with `main`; rebase only when you must push anyway.

Checks marked (coming) do not exist yet: follow the rule by hand and say so in the PR.

## Working on X: read the skill first

| Working on | Read |
|---|---|
| Picking an issue, claiming, a PR, review, CI, evidence | `skills/prdash-contributing/SKILL.md` |
| Writing or refining an epic, an issue or a spec; pulling a feature; spec-kit | `skills/prdash-specs/SKILL.md` |
| The system's structure, an extension point, an ADR | F00 epic ([#101](https://github.com/wdonaldson/side-car/issues/101)), `docs/architecture.md`, `skills/prdash-specs/SKILL.md` |
| GitHub or Azure DevOps API code, sync, rate limits | `skills/prdash-connectors/SKILL.md` |
| Worktrees, `claude -p`, prompts, findings, auto-review | `skills/prdash-agent-runner/SKILL.md` |
| Credentials, the local server, prompt injection, anything that touches a secret | `skills/prdash-security/SKILL.md` |
| SQLite schema, migrations, settings and the scope cascade | `skills/prdash-storage/SKILL.md` |
| A view, panel, keyboard shortcut, the diff viewer | `skills/prdash-ui/SKILL.md` |
| Writing or running tests, fixtures | `skills/prdash-tests/SKILL.md` |

## Current spec-kit plan

<!-- SPECKIT START -->
F00 Architecture foundation (#101): [plan](specs/000-architecture-foundation/plan.md) and [tasks](specs/000-architecture-foundation/tasks.md); ADRs 0001–0022 Accepted. Every task links to its issue; start with US1 (#102) and US3 (#107), then Phase 2 once the scaffold (#18) lands.
<!-- SPECKIT END -->
