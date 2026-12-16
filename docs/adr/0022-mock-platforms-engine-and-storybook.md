# 0022: Mock platforms, a mock engine and Storybook as the build harness

- Status: **Accepted** (owner, 2026-12-16)
- Date: 2026-12-16
- Deciders: owner

## Context

Every feature is proven end to end (constitution X) at three viewports (XII). Real GitHub and Azure DevOps orgs are slow, rate-limited, change under you, and can't hold client data in tests. AI engines cost money and aren't deterministic. The team works against enterprise Azure DevOps (PATs) and enterprise GitHub (SSH keys), so the app must work with every edition ([#145](https://github.com/wdonaldson/pr-review-dash/issues/145)).

## Decision

- **Mock platform servers** for GitHub (REST and GraphQL; GitHub.com, Enterprise Cloud and Enterprise Server paths) and Azure DevOps (REST with `api-version`; Services and Server collections), plus local bare repos served over HTTP and SSH. They are stateful, seeded from declarative **scenarios**, run on a fixed clock, and inject faults (rate limits, expired PAT, SSO-required, 5xx, slow, offline). The app runs against them unchanged: only base URLs and credentials differ ([#144](https://github.com/wdonaldson/pr-review-dash/issues/144)).
- **Sample code** comes from [wdonaldson/pr-reviewer-samplerepo](https://github.com/wdonaldson/pr-reviewer-samplerepo): synthetic multi-language code with one branch per fixture PR scenario. Both mocks build their repos and PRs from it; real PRs on it can be recorded for the contract tests.
- **A mock review engine** implementing the engine contract: scripted findings per fixture PR, usage and cost, and failures. Every e2e suite and `npm run dev:mock` use it; tests never call a real model. Real engines are scored separately by an on-demand evaluation harness ([#146](https://github.com/wdonaldson/pr-review-dash/issues/146)).
- **Fidelity**: mock responses are shaped from the platforms' published API descriptions; the connector contract suite runs against the mocks and, when available, recorded real responses, so drift fails a test.
- **Component library in Storybook**: every component and state has a story, with toolbars for theme, brand pack and viewport; Storybook interaction, accessibility and visual tests run in the gate for touched components ([#148](https://github.com/wdonaldson/pr-review-dash/issues/148)).
- Modes: `npm run dev:mock` (app plus mocks), `npm run e2e` (Playwright against mocks), `npm run storybook`, and the live app against real servers. The same code runs in all four.

## Consequences

- The mocks are code we own and must keep in step with the platforms; contract tests and recorded responses are the guard.
- New connector features start by extending the mock and its scenario, then the connector: test-first at the platform boundary.
- Demos and onboarding run with no credentials.

## Alternatives considered

| Option | Against |
|---|---|
| Sandbox orgs on the real platforms | Slow, rate-limited, shared state, needs accounts and tokens; Azure DevOps Server can't be sandboxed easily |
| Recorded responses only (replay) | No state: writes can't be read back, so review flows can't be proven end to end |
| Mock at the HTTP-client level (nock, MSW) | Skips the network and git layers the app really uses; worktrees can't clone |
