# 0021: No telemetry; data stays on the machine

- Status: **Accepted** (owner, 2026-12-16)
- Date: 2026-12-16
- Deciders: owner

## Context

PR Review Dash runs on developers' machines against client code. Clients will ask what leaves the machine. Telemetry and crash reporting would add a destination nobody chose.

## Decision

- No telemetry, analytics, crash reporting or update pings. Nothing is collected about users or their repositories.
- Client code and PR content go only to the GitHub and Azure DevOps hosts the user configured and the AI engine the user chose, through any proxy the user set.
- Diagnostics bundles exist only when the user creates one; they are redacted and pseudonymized by default ([ADR-0017](0017-logging-correlation-and-activity.md)).
- A test keeps a network-destination allowlist: the app may only open connections to configured platforms, engines, proxies and loopback. Any other destination fails the test ([ADR-0018](0018-testing-by-section-and-ac-traceability.md)).

## Consequences

- We learn about problems only from users and their diagnostics bundles; the Activity log and logs must be good enough for that.
- Usage metrics for the product itself, if ever wanted, need a new ADR and an explicit opt-in.

## Alternatives considered

| Option | Against |
|---|---|
| Opt-out telemetry | A destination clients didn't choose; hard to defend in client environments |
| Opt-in telemetry from day one | Adds a hosted component in phase 1 (constitution Constraints) |
