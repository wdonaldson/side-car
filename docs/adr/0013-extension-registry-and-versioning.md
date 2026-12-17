# 0013: Extension registry and contract versioning

- Status: **Accepted** (owner, 2026-12-16; amended 2026-12-17: no contract version bumps before v0.1)
- Date: 2026-12-16
- Deciders: owner

## Context

Constitution VII and AC-F00-2.1–2.4 require each extension point to have a versioned interface, a registry, a reference implementation and a contract suite, and CI to fail when a contract changes without a version bump. The epic asks whether v1 loads plugins from outside the repo. Research: [feature-integration](../../specs/000-architecture-foundation/research/feature-integration.md) §4.

## Decision

- **Contracts** live in `packages/contracts`, one file per contract, each exporting a `*_CONTRACT_VERSION` (semver) and a contract test kit. Drafts are in [specs/000-architecture-foundation/contracts](../../specs/000-architecture-foundation/contracts/).
- **Code extension points**: source connector, review engine, ranking signal, Focus reason, notification channel, settings key, fact provider, criteria operator, system alert source. **Data extension points** (JSON Schema, versioned): criteria kinds (including urgency criteria and auto-review rules, [ADR-0014](0014-criteria-engine.md)) and theme/brand packs.
- **Registry** per contract, filled only from `server/src/registrations.ts` with static imports. `register()` rejects a wrong contract name, a duplicate id, a different major, or a minor newer than the host's. It also registers the extension's settings keys.
- **Built-in only in v1.** No loading from outside the repo; the contracts allow it later with signing and sandboxing.
- **Version gate (AC-F00-2.4).** `scripts/check-contracts.ts` (TypeScript compiler API, no API Extractor: a contract file is one file of types, so a syntactic pass needs no build) writes `packages/contracts/api/<contract>.api.md`; `check:contracts` diffs the source against that baseline and the baseline against `origin/main`. A changed report with an unchanged version fails; a removed or narrowed member without a major bump fails. Data schemas follow the same rule.
- **Before v0.1 (amended 2026-12-17, owner).** While the root `package.json` version is below 0.1.0, a changed code contract (`*_CONTRACT_VERSION`) needs an updated baseline but no version bump: nobody outside this repository uses the contracts yet, and the bumps mostly caused merge conflicts. Data schemas (`*_SCHEMA_VERSION`) and database migrations keep their rules. The full rule returns by itself with the 0.1.0 version.
- **Contract suites** run against every registered implementation, including the test-tree fakes (fake platform, fake engine, sample criterion) that prove AC-F00-2.2 and 2.3.

## Consequences

- Adding a connector, engine or criterion touches its folder and one registration line (SC-F00-1).
- Contract changes are visible in review as an `.api.md` diff.
- Third parties cannot add extensions without a release, by design for v1.

## Alternatives considered

| Option | Why it lost |
|---|---|
| Dynamic plugins from a folder or npm | Needs signing, sandboxing and a trust model; out of scope for v1 |
| Auto-discovery by file convention | Hidden wiring; harder to review than one file |
| Manual version review | Erodes as contributors and agents multiply |
| One version for all contracts | Every change bumps everything; compatibility checks become meaningless |
