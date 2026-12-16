# 0018: Testing by section and AC traceability

- Status: **Accepted** (owner, 2026-12-16)
- Date: 2026-12-16
- Deciders: owner

## Context

Constitution X requires test-first section logic, an e2e suite per section, AC-tagged proofs, and a fast gate that runs only what a PR touches (AC-F00-8.2, 8.3, SC-F00-4). Tests must never hit live APIs or depend on the clock. Research: [testing-and-logging](../../specs/000-architecture-foundation/research/testing-and-logging.md) §0–3.

## Decision

- **Manifest-driven.** `sections.json` ([ADR-0007](0007-sections-and-dependency-rule.md)) generates one Vitest project and one Playwright project (or integration suite) per section, plus the affected-section map.
- **Viewports.** Every UI section's Playwright project runs at three viewports: phone (390×844, touch), tablet (768×1024, touch) and desktop (1440×900). An AC with a screen passes only when it passes at all three (constitution XII). PR evidence screenshots include the phone view.
- **Test-first** for domain logic: signals, criteria and operators, eligibility, whose-turn, resolvers, cost estimates, the event pipeline, redaction, migrations. Test-alongside for UI layout, connector mapping (record first), git plumbing and config. A **fails-on-base check** runs the PR's new tests on `main`: blocking for `type:bug`, advisory for features.
- **Affected detection** (`scripts/affected.ts`): diff → sections by glob → add sections that depend on them → escalate to all on root config, lockfile, `sections.json`, test config, `shared` contracts or the shared fixture set. The gate runs whole affected projects. The full suite runs on `main` after merge and before a release; a miss there fixes `dependsOn`.
- **Budgets**: `npm run ci` < 90 s; `e2e:affected` < 3 min; together under 5 minutes for a one-section change on a 2020-era laptop. Crossing a budget warns with the slowest tests; fix, never skip.
- **Fixture platform server**: connectors point at an in-process server that replays recorded GitHub and ADO responses, with scenarios (rate-limited, offline, new comment), a queryable request log, and strict mode (an unrecorded request fails, naming its key). A loopback-only network guard refuses anything else. Recording runs only on a maintainer machine against sandbox orgs, through the redactor.
- **Deterministic time and ids**: `Clock` and `Ids` ports only (ESLint bans `Date.now()`, `Math.random()`, `randomUUID()` elsewhere); `--test-mode` adds `/__test/clock` and `/__test/reset`, unreachable from any setting.
- **Suites**: Playwright per section with a screen, tests tagged `@AC-Fnn-x.y`, both platforms parameterized. `connectors` and `workspace` have integration suites. Pixel diffs only in `theming`.
- **Evidence**: `shot(page, AC, name)` writes shots and a manifest; `npm run evidence` builds the PR's Evidence block; `npm run shots:spec` re-takes `docs/visuals/`.
- **Traceability**: `check:ac` static mode (in `ci`) fails on orphan tags, quarantine without an issue, and ticked ACs without a proof; results mode writes `reports/ac-traceability.{json,md}` with `proven`, `failing`, `flaky`, `skipped`, `unproven` or `orphan` per AC. ACs with nothing to drive in a browser declare `unit`, `integration` or `check` in `specs/<feature>/ac-proof.json`.
- **Flakes**: 0 retries locally, 1 in CI; pass-on-retry is quarantined the same day with an issue.

## Consequences

- One-section PRs stay fast; the full suite still runs on `main`.
- Every AC has a visible status that `/speckit-converge` and `/speckit-github-sync` use.
- Per-AC proof types change how constitution X reads (owner decision 3).
- `skills/prdash-tests/SKILL.md` must drop "e2e only after `approved-for-ci`" for fixture-based suites.

## Alternatives considered

| Option | Why it lost |
|---|---|
| `vitest --changed` as the gate | The module graph misses SQL and fixture changes |
| Live sandbox APIs in CI | Slow, flaky, needs secrets in CI |
| MSW or nock per test | No shared recordings across contract and e2e tests; no request log for "nothing was posted" |
| Screenshot diffs everywhere | Baseline churn slows every UI PR |
| Playwright for every AC, no exceptions | Back-end ACs would need fake screens |
