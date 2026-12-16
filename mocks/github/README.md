# @prdash/mock-github

A stateful GitHub mock for development and tests (ADR-0022, #144). First slice: read endpoints only.

```
npm start -w @prdash/mock-github -- [scenario.json] [port]     # default: mocks/scenarios/default.json, port 4010
```

- **Endpoints**: PR list, details, files, reviews, review comments, issue comments, requested reviewers, check runs, `contents` (CODEOWNERS), orgs, repos, teams, `/user`, `/rate_limit`, and the review-threads GraphQL query at `/graphql` and `/api/graphql`. Everything is served at the root (GitHub.com) and under `/api/v3` (Enterprise Server). Any other endpoint, any write and any other GraphQL operation answers `501` naming it.
- **Auth**: `Authorization: Bearer <t>` or `token <t>`; valid tokens are listed in the scenario and must start with `mock-`. Real tokens are never accepted or logged.
- **Scenario**: JSON, validated on load (`parseScenario`); unknown fields and dangling references are errors.
- **Faults**: set on the server (`mock.faults.add({ kind: 'secondary-rate-limit', times: 1 })`) or per request with `x-mock-fault: latency:250,server-error:503`. Kinds: `primary-rate-limit`, `secondary-rate-limit`, `expired-token`, `sso-required`, `server-error`, `latency`, `partial-pages`.
- **Clock**: fixed at the scenario's `now`; pass `createFixedClock()` to move it.
