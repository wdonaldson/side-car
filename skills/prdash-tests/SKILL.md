---
name: prdash-tests
description: Use when writing, placing or running tests, or creating or updating fixture data, in side-car.
---

# Tests and fixtures

- **One section:** `npm run test:section -- <section>` runs that section's Vitest project (anything after the name goes to Vitest); an unknown name lists the sections that have tests. Its Playwright suite is `npm run e2e -- --project "<section>-*"`.
- **Gate:** `npm run ci` runs lint, typecheck, `check:sections`, `check:adrs`, `check:docs`, `check:skills`, `check:secrets`, `check:ac` and the unit tests of the **sections your change touches** (`test:affected`; constitution X; [testing ADR](../../docs/adr/0018-testing-by-section-and-ac-traceability.md)). Run it before every commit. Run `npm run e2e:affected` on every push: the Playwright suites run against the mocks and need no approval. `npm test` and `npm run e2e` run everything; do that on `main` after a merge. Only live-API contract tests are opt-in.
- **Test-first by section:** write a section's logic test-first (rules, resolvers, ranking, eligibility, cost estimates, event handling). UI layout is tested alongside.
- **Every AC has a tagged proof:** a Playwright test named or tagged `@AC-Fnn-x.y` in the section's suite, on fixture data; `check:ac` reports ACs with no proof.
- **Where tests go:** next to the module (`*.test.ts`). Each acceptance criterion in an issue maps to at least one test or one screenshot in the PR. Regression tests go in the module's existing test file, not a new file per bug.
- **Fixtures** (the mock platforms and scenarios under `mocks/`):
  - a made-up company (contoso), with about 50 PRs across 3 GitHub orgs and 2 ADO orgs and their projects;
  - agent and human authors, force-pushed PRs, a 2,000-file PR, CODEOWNERS and ADO required-reviewer policies, mentions, stacks, failing checks, an incident-linked PR, a hotfix-branch PR, and a prompt-injection PR;
  - a fixture git repo per platform for worktree tests.

  Recorded API responses are scrubbed of secrets.
- **Connector contract tests** run the same suite against both connectors' fixtures.
- **The resolver** gets property tests over random scope trees.
- **UI:** Playwright drives the app on fixture data, and also captures PR evidence screenshots with `shot(page, testInfo, 'AC-Fnn-x.y', 'name')` from `e2e/support/shots.ts` (never a raw `page.screenshot`). It writes nothing unless `PRDASH_EVIDENCE=1`; then `npm run evidence` builds the PR's Evidence block grouped by AC and viewport. Attach the images to the PR, do not commit them. `npm run shots:spec -- F02` re-takes the committed `docs/visuals/F02-*` pictures from the tests tagged for that feature.
- **The agent runner** uses a fake engine for unit tests, plus one opt-in test with the real `claude -p` (skipped unless `PRDASH_REAL_AGENT=1`).
- **Accessibility in a UI suite:** call `e2e/support/a11y.ts`, never `AxeBuilder` directly. `expectAccessible(page, label, { within? })` runs axe at WCAG 2.2 AA, checks every control has an accessible name and walks Tab through the page (every control reachable, no trap, nothing clickable that cannot take focus); `expectNoAxeViolations` is axe alone, for a state where only the markup changed. An exception passes `exclude` with a `why`. The helper's own proof is `e2e/shell/a11y-helper.spec.ts`.
- **A test never reads the machine it runs on:** the runner sets `PRDASH_HOST_ENVIRONMENT=none` for every project, so power and network are "not detected" and the worker never holds a run for battery or a metered network (a test that passes on AC and fails on a laptop on battery is this bug, #212). A test that needs a state passes `createFakeEnvironment()`. `service/test/host-environment-guard.test.ts` fails if the real reader becomes reachable from anywhere but `bin/worker.ts`.
- **Which ACs pass, not only which have a proof:** `npm run check:ac` is the static half. `npm run report:ac -- --run` (add `--e2e` for Playwright) writes `reports/ac-traceability.json` and `.md` with a status per AC: `proven`, `failing`, `flaky`, `skipped` (no test of the proof ran), `unproven` or `orphan` (a test tagged with an AC no spec defines). It exits 1 when an AC is failing.
