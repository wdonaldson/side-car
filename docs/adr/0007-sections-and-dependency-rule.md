# 0007: Sections, tiers and the dependency rule

- Status: **Accepted** (owner, 2026-12-16); amended by [0023](0023-ui-primitives-section.md)
- Date: 2026-12-16
- Deciders: owner

## Context

Constitution X divides the app into sections that each own code, tests, an e2e suite and a log namespace. F00 must say what the sections are, which way dependencies go, and how CI stops the boundaries from eroding (AC-F00-1.1, 1.2, 5.1–5.3, 8.1). Research: [feature-integration](../../specs/000-architecture-foundation/research/feature-integration.md) §1–2, [testing-and-logging](../../specs/000-architecture-foundation/research/testing-and-logging.md) §0.

## Decision

- The app has **21 sections** in seven tiers plus two web-only sections. The list, with owned data, epics, namespaces and suites, is in [docs/architecture.md](../architecture.md#sections). `core` (pure types, logger, ids, clock) is a package, not a section.
- Every section has the same shape: `domain/` (pure, test-first), `app/` (use cases, consumers, job handlers), `adapters/` (I/O), `api/` (routes), `index.ts` (the only public surface). Web screens live in `web/src/sections/<section>/` and belong to the section of the same name.
- **Dependency rule**:
  1. A section imports only lower tiers, plus `core`, `contracts` and `shared`. Same-tier edges are allowed only where listed in the manifest, and must stay acyclic.
  2. Cross-section imports go through `index.ts`.
  3. `domain/` has no I/O imports.
  4. Capabilities are confined: SQLite to `storage`; processes to `workspace` and the engine adapters; secret reads to `credentials`; connector writes to `actions`; the override table to `settings`; `pm2` to the launcher.
  5. `web` imports only `shared`.
  6. Literal styles live only in `web/src/theme/tokens`.
  7. Built-in extensions register in one file, `server/src/registrations.ts`.
- **`sections.json`** at the repo root is the machine copy: id, tier, paths, dependsOn, epics, namespace, suites. It generates the dependency-cruiser rules, the Vitest and Playwright projects and the affected-section map. `check:sections` fails if it differs from `docs/architecture.md`.
- Checks: dependency-cruiser (rules 1, 2, 4, 5), ESLint (3, 4, raw settings reads, `console.*`), stylelint (6). Each failure names the import or the token to use.

## Consequences

- Every behaviour in F01–F18 has one owning section (table in `docs/architecture.md`).
- A one-section PR runs a small slice of the tests (ADR-0018).
- Adding a section means editing `sections.json`, the architecture table and an ADR.
- 21 suites to maintain. Mitigated by one generated config.

## Alternatives considered

| Option | Why it lost |
|---|---|
| 14 sections, ranking and Focus merged (testing research) | F03 alone has 30 ACs; the merged suite would be the slowest on most PRs |
| Plain layers (UI/API/domain/ports) with no sections | No ownership, no per-section suites or namespaces; fails constitution X |
| One npm package per section | Heavy tooling and build graph for a single-user app; dependency-cruiser gives the same boundary |
| `tiers.json` and `sections.json` side by side | Two sources drift; one manifest is enough |
