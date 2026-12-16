# 0012: Server–web API and the click-only write path

- Status: **Accepted** (owner, 2026-12-16)
- Date: 2026-12-16
- Deciders: owner

## Context

Principles I and IV, restated in seven epics, must be enforced structurally (AC-F00-4.2, #106): one code path can post, and it needs proof of a click. The UI needs one typed, versioned API. Research: [feature-integration](../../specs/000-architecture-foundation/research/feature-integration.md) §4, §7.5, [hosted-future](../../specs/000-architecture-foundation/research/hosted-future.md) S8–S9, [testing-and-logging](../../specs/000-architecture-foundation/research/testing-and-logging.md) §4.

## Decision

- **Posts are always made as the user** (owner, 2026-12-16): the write path accepts only the user's personal credential for the target source. A service-account or shared credential may sync and read, never post; the connector refuses the write with a clear reason. The confirmation names the account that will post (AC-F12-6.1–6.3).
- **No standing rule changes reviewers** (owner, 2026-12-16): away mode holds requests locally and offers a one-click "Route to <backup>?" per request; the reviewer change is posted only on that click (AC-F03-6.6).

- **API.** `/api/v1/*` defined by TypeBox route schemas in `packages/shared` (a route table of method, path, body and response). The server validates every request body and every response against them; the web uses a typed client in the same package, derived from the same table, that checks each reply and throws a typed error otherwise. Adding a field or a route stays in `v1`; any other change is `/api/v2`. WebSocket messages are `{v, type, …}` and carry invalidations only (`invalidate{keys, seq}`), never data or commands.
- **Auth** is unchanged from ADR-0002: loopback only, per-launch token, Host and Origin checks, no CORS.
- **One write path.** Every write to GitHub or Azure DevOps is an `Action` handled by the `actions` section (`contracts/actions.ts`):
  1. **Intent.** On one click or key press the UI calls `POST /api/v1/actions/intent` with the exact write it is about to ask for (kind, PR, surface, key, the confirmation shown, the head SHA seen). The server answers with an **action id**: unguessable, single use, valid 60 seconds, bound to the session (the launch token) and to that kind and PR. Votes, merges, auto-merge and reviewer changes need the confirmation text or the intent is refused. This route is the only way to obtain an id; it is reachable only with the launch token, and no background code (worker, agent run, criterion, auto-review rule) holds one.
  2. **Write.** The UI sends the action id with the write. `actions` redeems it (known, unused, unexpired, same session, same kind and PR) into an `ActionContext`, then applies the approval policy from `review/domain` (every file viewed, head unchanged, not own PR, not the accountable owner of an agent PR), bulk eligibility and the **cap of 5 in code**.
  3. It posts through the connector's write port, which takes the `ActionContext` as a required argument.
  4. It updates the store from the platform's response (never optimistically for posts) and records a `post` Activity entry.
- **Boundary.** Only `actions` may import `connectors/write` (dependency-cruiser; until that check lands, a test searches the source for `ConnectorWrites`, `ActionContext` and `.writes` outside `actions` and `packages/contracts`). `ActionContext` is branded with a type that has no value outside `actions`, so a literal does not compile; `actions` also keeps the contexts it issued and refuses any other, or a second use of one. Its public surface is the route handlers and nothing that mints or redeems. No criterion kind has a post field ([ADR-0014](0014-criteria-engine.md)).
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
