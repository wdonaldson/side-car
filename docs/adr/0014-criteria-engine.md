# 0014: Criteria engine for views, urgency, triggers and pre-filters

- Status: **Accepted** (owner, 2026-12-16)
- Date: 2026-12-16
- Deciders: owner

## Context

AC-F00-2.5 and F17 ([#118](https://github.com/wdonaldson/side-car/issues/118)) require views, urgency criteria, auto-review triggers and bulk pre-filters to be data evaluated by one engine over a documented fact catalogue, with safety floors kept in code. Risk tiers, agent detection and the fast path have the same shape. Research: [feature-integration](../../specs/000-architecture-foundation/research/feature-integration.md) §5.

## Decision

- **`criteria` section, tier 1**: schema, validator, compiler, three-valued evaluator, explainer, fact catalogue, pack import and export. Pure; reads settings only. Contract: `contracts/criteria.ts`.
- **Facts.** Named, typed, documented values about a PR (or source, or event), each with an origin (`platform`, `derived`, `criteria`, `ai`), a stratum and an owning section. Fact providers live in the owning sections and are wired in `registrations.ts`. The catalogue is versioned (`facts@1.x`); facts are deprecated, never silently removed. **Adding a fact is the code extension point.**
- **Criteria are data**: `{schemaVersion, id, kind, version, when, then, params, enabled}` with `all`/`any`/`not`, typed operators and file quantifiers. Kinds: `view`, `group`, `urgency`, `auto-review`, `risk-tier`, `fast-path`, `bulk-prefilter`, `agent-detector`, `ranking-flag`. Limits: depth 8, 64 nodes, 200 per scope.
- **Safety by schema and code:**
  - No `then` schema can post, approve, merge or change reviewers.
  - The `ai` origin is quarantined: the validator rejects `ai.*` facts in `risk-tier`, `fast-path`, `bulk-prefilter` and `agent-detector`.
  - **Floors are code, applied after criteria**: `result = user(pr) AND floor(pr)`, so user criteria only narrow. Floors: bulk approve (human-authored, low risk, every file viewed, green checks, no open AI findings, content check, at most 5); fast path (AI can only remove); risk tier (AI never lowers); auto-review (only queues a run; backfill off; caps apply after the match); urgency (static list). The approve gate is not a criterion at all.
  - Untrusted PR text is reachable only through `containsAny` with literal strings; no regex.
- **Three-valued logic**: a missing fact is `unknown`; a criterion matches only on `true`; the explanation says which fact was unknown.
- **Strata**: a criterion that defines a fact may use only lower strata; cycles are rejected on save.
- **Storage**: criteria are one settings collection key, `criteria`, merged per item by id through the cascade. Each save bumps `version` and writes a history row; results record the version, so "why" is reproducible.
- **Evaluation**: compile once per (id, version, scope); incremental on change events using a fact → criteria index; full re-evaluation on settings change. Results materialized in `criteria_result`; explanations recomputed on demand. Budget: all criteria over 500 PRs under 50 ms in the worker, checked by `bench:criteria`.
- **Packs**: a versioned JSON file; import validates every criterion; invalid ones are listed and disabled, the rest apply. Built-ins ship as `packs/builtin.json`.
- **Extension points**: urgency criteria and auto-review rules become data kinds with schema, registry, built-in pack and contract suite. Ranking signals and Focus reasons stay code. Non-PR urgency (credential expiry, worker down) is a code `SystemAlertSource`. This needs a MINOR amendment to constitution VII.

## Consequences

- Policy changes are configuration, not releases (SC-F17-1); every view can explain itself.
- Principle II becomes a validator rule; principle I and IV floors are code no setting reaches.
- The fact catalogue becomes a public, versioned vocabulary to maintain.
- Constitution VII's list changes (owner decision 2). Whether a lower scope may replace `when` entirely is owner decision 14.

## Amendments

- **2026-12-17, central fact catalogue (F17 planning, owner answer 2).** The Decision says fact providers live in the owning sections. Most owners (F04, F05, F08, F09) are unbuilt, and a pack or the editor can only be validated against a catalogue that exists before they do. So for now **one catalogue file in `criteria`** (`domain/catalogue.ts`) defines every fact once, naming its owner section; a provider in that section declares the ids it fills, and a contract test ties each declaration to its catalogue entry. A fact no provider fills yet is `unknown` and marked "not available yet" in the editor. Per-provider definitions come as each fact owner is built: its entries then move to its section's provider and the catalogue is assembled from the registered providers. The documentation page `docs/criteria-facts.md` is generated from the catalogue (`npm run gen:facts`).

## Alternatives considered

| Option | Why it lost |
|---|---|
| Code-only registries (today's draft) | Every policy change is a release; no per-scope tuning |
| json-rules-engine, JSONLogic, CEL | Weak typing, no three-valued logic, explanations bolted on |
| SQL views | No per-scope resolution, no explanations, ties policy to the schema |
| A scripting language in criteria | Out of scope in F17; unbounded evaluation and a much larger attack surface |
