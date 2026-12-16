# 0012: Server–web API and the click-only write path

- Status: **Accepted** (owner, 2026-12-16)
- Date: 2026-12-16
- Deciders: owner

## Context

Principles I and IV, restated in seven epics, must be enforced structurally (AC-F00-4.2, #106): one code path can post, and it needs proof of a click. The UI needs one typed, versioned API. Research: [feature-integration](../../specs/000-architecture-foundation/research/feature-integration.md) §4, §7.5, [hosted-future](../../specs/000-architecture-foundation/research/hosted-future.md) S8–S9, [testing-and-logging](../../specs/000-architecture-foundation/research/testing-and-logging.md) §4.

## Decision

- **Posts are always made as the user** (owner, 2026-12-16): the write path accepts only the user's personal credential for the target source. A service-account or shared credential may sync and read, never post; the connector refuses the write with a clear reason. The confirmation names the account that will post (AC-F12-6.1–6.3).
- **No standing rule changes reviewers** (owner, 2026-12-16): away mode holds requests locally and offers a one-click "Route to <backup>?" per request; the reviewer change is posted only on that click (AC-F03-6.6).

- **API.** `/api/v1/*` defined by TypeBox route schemas in `packages/shared`; Fastify validates requests and responses from them; the web uses a typed client derived from the same definitions. WebSocket messages are `{v, type, …}` and carry invalidations only (`invalidate{keys, seq}`), never data or commands.
- **Auth** is unchanged from ADR-0002: loopback only, per-launch token, Host and Origin checks, no CORS.
- **One write path.** Every write to GitHub or Azure DevOps is an `Action` handled by the `actions` section (`contracts/actions.ts`):
  1. The UI mints an action id for one click or key press and sends an `ActionContext` (surface, key, confirmation shown, head SHA seen).
  2. `actions` verifies it (unused id, matching principal, confirmation present for votes, merges and reviewer changes), applies the approval policy from `review/domain` (every file viewed, head unchanged, not own PR, not the accountable owner of an agent PR), bulk eligibility and the **cap of 5 in code**.
  3. It posts through the connector's write port, which takes the `ActionContext` as a required argument.
  4. It updates the store from the platform's response (never optimistically for posts) and records a `post` Activity entry.
- **Boundary.** Only `actions` may import `connectors/write` (dependency-cruiser). Background code has no way to build an `ActionContext`. No criterion kind has a post field ([ADR-0014](0014-criteria-engine.md)).
- **Confirmation model** is shared: what happens, who sees it, whether it can be undone.

## Consequences

- Principles I and IV are a type, a boundary and one code path; a post without a click does not compile.
- Every post is in Activity with the click that caused it (AC-F00-8.5).
- Away-mode auto-routing (AC-F03-6.6) cannot be built as written: it needs an owner decision.
- Adding a write kind means a connector method, an action handler and its e2e test.

## Alternatives considered

| Option | Why it lost |
|---|---|
| Checks in each route that writes | Convention only; seven epics would re-implement them |
| OpenAPI with generated client | An extra build step; TypeBox gives the same types directly |
| tRPC | Couples web to server types beyond `shared`; harder to version |
| GraphQL | Not needed for one client |
| Optimistic UI for posts | Shows state the platform may reject |
