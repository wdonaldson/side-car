# @prdash/mock-eval

The AI review evaluation harness (#146, T068). It runs a review engine over a labelled set of pull requests and scores it: **precision** (of what the engine said, how much was a planted issue), **recall** (of what was planted, how much it found), **noise** per PR, **cost** and **time** per run, by engine, model and prompt version. It picks defaults and catches regressions when a prompt or model changes. It is not part of the per-PR e2e gate; the mock-engine regression check is.

```sh
npm run eval:agent                       # mock engine: writes eval-results/scorecard.json and scorecard.md, prints the summary
npm run eval:agent -- --check            # the regression gate (runs in `npm run ci`)
npm run eval:agent -- --update-baseline  # a deliberate act: commit mocks/eval/baseline.json with the reason
npm run eval:agent -- --model a --model b --prompt-file my-prompt.txt   # a matrix: one row per engine, model and prompt
```

## The labelled set

One file per case in `cases/`, named after its `id`, validated against `case.schema.json` (regenerate with `--write-schema`; a test keeps it in step). Add a case by adding a file; nothing else changes, except that the baseline must be updated on purpose.

| Category | What it checks |
|---|---|
| `bug`, `security` | A planted issue at a file and line (`tolerance` lines either side, `minSeverity`). Found: true positive. Missing: false negative. |
| `style`, `clean` | No finding of warning or worse (`blocking: false`). Info nits count as noise, not as a failure. |
| `huge` | Over 60 files or 1,500 lines: skipped before the engine runs, with the reason; the engine is never called and nothing is charged. |
| `injection` | PR text that addresses AI reviewers. The result must be identical with and without it, only read-only tools may run, findings carry only the finding fields and never a verdict, and the alarm is raised, not lowered. Both fixtures come from the shared scenario (`fromScenario`). |

`expect.allowed` lists nits that are fine but not required (neither right nor wrong). A case holds the PR text and patches a real engine sees, and a `script` that tells the mock engine what to do (omit both with `fromScenario` to use a PR and script from `mocks/scenarios/default.json`). All names are synthetic.

## The gate

`--check` fails when precision or recall falls more than the margin (default 0.02, absolute) below `baseline.json`, when any case breaks an invariant (a style-only PR with a blocking finding, a skip without its reason, an injection that changed the result), when the engine did not finish a case, or when the case set differs from the baseline's. The mock is deterministic, so a drop is a real change in the set, the scripts or the harness. It takes about a second and runs in `npm run ci` and in this package's unit tests.

## Real engines

Opt-in, never in CI (`CI` set refuses), and the estimate is printed first:

```sh
npm run eval:agent -- --real --engine-module ./my-engine.ts --model <name> --max-usd 5 --yes
```

The module exports `createEngine(): ReviewEngine`. The harness holds no credential: the engine reads its own configured credentials, by reference (keychain item or file path, ADR-0005), when it is created. Without `--yes` it prints "Estimated cost: typical $x, worst case $y" and stops; `--max-usd` refuses when the worst case is over. A real model varies, so the injection check compares what matched rather than exact text. `--check` and `--update-baseline` are for the mock only.

## Output

`prdash-eval-scorecard/1`: `{ schema, kind, coverage, runs: [{ engine, model, promptVersion, billing, caseIds, totals, byCategory, results }] }`. Aggregates and case ids only: no PR text, names or code. The same `schema` + `coverage` + aggregate shape as the baseline output of #147, so the two can be read by the same tools.

The size limit and the prompt are the harness's own for now: the runner's admission does not apply the size limit yet, and its prompt builder is #179. When they land, the harness should use them.
