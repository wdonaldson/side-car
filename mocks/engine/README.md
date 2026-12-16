# @prdash/mock-engine

A scripted, deterministic `ReviewEngine` for e2e tests and `npm run dev:mock` (ADR-0022, #146). It never calls a model and never reads the prompt beyond one line. First slice: the engine; the evaluation harness comes later.

```ts
const engine = createMockEngine({ scenario /* parsed default.json */, billing: 'subscription', stepMs: 0 });
```

- **Which PR**: the prompt must carry a line `Pull request: <repo>#<number>` (`targetLine()` builds it; the runner's prompt builder will use it). `repo` is `org/repo` for GitHub and `org/project/repo` for Azure DevOps. Anything else in the prompt is ignored, which is what makes the injection fixtures safe. No target, or an unscripted PR, is a clean review.
- **Script**: the `engine` section of `mocks/scenarios/default.json` (validated, unknown fields are errors; a finding can only carry `path, line, severity, title, body`). Per PR: `findings`, `turns`, `tokensPerTurn`, `wallMsPerTurn`, `tools`, `denied` (sandbox refusals, surfaced as `denied` events), `failure`, `message`, `resetsInMs`.
- **Failures**: `timeout` (limit: wall), `silence` (limit: silence), `usage-limit` (outcome `plan-limit`, `resetsAt` in epoch ms on the mock clock, `Usage.planLimitHit` set), `malformed` and `refusal` (`invalid-output`, raw text that is not findings), `error`, `transient-error`. Limits also bite on a clean script: turns, wall clock, silence and, on a metered run, budget.
- **Billing**: `api-key` is metered at the scenario's list-price rates (`computed-list-price`, cache reads at a tenth of input); `subscription` counts tokens and reports no dollars (`costBasis: none`), so budget limits never bind.
- **Estimates**: heuristic from the script (`p90` is 1.5x), `calibrated` on the median of `RunHistory` when there is some.
- **Faults at run time**: `engine.faults.add({ kind: 'fail', failure: 'usage-limit', times: 1, pathPrefix: 'contoso/web-app' })`, `{ kind: 'not-installed' }` (probe), `{ kind: 'canary-fail' }`.
- **Contract**: passes `reviewEngineContract` (metered, subscription, and once per scripted failure).
- **Logs** (optional `logs` factory): `prdash:agent-runner:mock-engine`, ids and outcome only.
