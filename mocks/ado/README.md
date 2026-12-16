# @prdash/mock-ado

A stateful Azure DevOps mock for development and tests (ADR-0022, #144). First slice: read endpoints only.

```
npm start -w @prdash/mock-ado -- [scenario.json] [port] [services|server]   # default: mocks/scenarios/default.json, 4020, services
```

- **Seed**: the `ado` section of the same scenario file that seeds the GitHub mock (`now` is shared). Validated on load; unknown fields and dangling references are errors.
- **URLs**: `/{org}/_apis/...` and `/{org}/{project}/_apis/...` (Services); the first segment is the collection on Server. Projects match by name or id. Resource names match in both spellings (`pullRequests`, `pullrequests`).
- **Endpoints**: projects, teams and members, repositories, items (file content), pull requests (list by status, creator, reviewer, branches; details), iterations and their changes, threads and comments, reviewers and votes, linked work items, policy configurations and evaluations, `connectionData`, identities. Anything else, and every write, answers `501` naming the method and path.
- **Flavours**: `services` accepts api-version 5.0 to 7.1; `server` (Azure DevOps Server 2022) 5.0 to 7.0. A version may carry `-preview[.n]`. A missing version is a 400 (`VssInvalidApiResourceVersionException`), an unsupported one a 400 (`VssVersionOutOfRangeException`), and preview resources (policy evaluations, identities) need `-preview` (`VssInvalidPreviewVersionException`). `connectionData` takes no version. These messages follow the service's wording; they are approximations, not recordings.
- **Auth** (choices, not recordings): `Authorization: Basic base64(<any user>:<PAT>)`, normally an empty user. The scenario lists the valid PATs (`mock-...` only) and an optional `expiresAt`, checked against the mock's clock.
  - Services, no `Authorization` header: `203` with an HTML sign-in page and `X-TFS-FedAuthRedirect`, as the hosted service answers an unauthenticated API call.
  - Server, no header: `401` with `WWW-Authenticate: Basic`.
  - Either flavour, header present but the PAT is unknown, expired, malformed or not Basic (Bearer): `401`, body `TF400813`.
- **Paging**: `$top`/`$skip` (default 100) on pull requests, teams and members; `$top` plus `x-ms-continuationtoken` and `continuationToken` on projects and policy configurations; `nextSkip`/`nextTop` in the body of iteration changes.
- **Faults**: on the server (`mock.faults.add({ kind: 'throttle', times: 1 })`) or per request (`x-mock-fault: latency:250,server-error:503`). Kinds: `throttle` (429, `Retry-After`, `X-RateLimit-*`, `TF400733`), `expired-token` (401), `server-error`, `latency`, `partial-pages` (caps page size so clients must keep paging).
- **Policy evaluations** are derived from votes, threads and linked work items unless the scenario scripts a result (builds always need one).
