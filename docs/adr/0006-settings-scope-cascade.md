# 0006: Settings and credentials cascade by scope

- Status: Accepted. Amended by [ADR-0012](0012-api-and-click-only-write-path.md) (2026-12-16): a per-scope service-account or shared credential may sync and read, never post; posts use the user's personal credential. Amended by [ADR-0015](0015-agent-cost-ledger-and-budgets.md) (2026-12-16): cost and run caps combine by minimum along the scope path; a lower scope can tighten a cap, never raise it.
- Date: 2026-12-16
- Deciders: owner

## Context

Different projects need different models, prompts, raise thresholds, setup commands and credentials. Examples: a client project on a licensed agent, a data project where code must not leave the machine, a project with its own service-account PAT, a repo with a read-only deploy key.

## Decision

- Scopes form a tree: **Global → source** (a GitHub host or an ADO org) **→ org or project** (GitHub org or ADO project) **→ repo**.
- Every overridable setting resolves by walking from the repo up to Global and taking the first value set. Code calls `settings.get(key, scope)`, never a raw value.
- Credentials start at the source level (Global has none) and can be overridden at project or repo level.
- Some settings are Global-only (limits and budget, storage, polling, worktree location). The UI marks them.
- The UI shows, for every value, where it comes from, with Override and Reset.

## Consequences

- One resolver, tested once, used everywhere.
- Exported settings include overrides but never secrets ([ADR-0005](0005-secrets-by-reference.md)).

## Alternatives considered

| Option | Why it lost |
|---|---|
| Global settings only | Projects need different models, prompts, thresholds, setup commands and credentials (Context) |
| A config file committed in each repo | Needs write access to every repo, and repository content is untrusted input; the app's own scope tree is under the user's control |
| A full copy of every setting at each scope | No inheritance: a change at Global would not reach scopes that never meant to differ, and the UI could not show where a value comes from |
