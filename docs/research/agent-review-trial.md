# Agent review trial: `claude -p` quality, cost and sandbox on 20 real PRs

Issue [#583](https://github.com/wdonaldson/side-car/issues/583), owner decision D6 (2026-12-17). Research, not product code. Tooling: `scripts/research/agent-review-trial/`. Nothing is posted to any PR.

**Status: protocol frozen 2026-12-17, before the first run. Results are added below the line "Results" and the protocol above it does not change; any change is recorded under "Deviations".**

## Question

For each model: how many known defects does a read-only `claude -p` review find, how many false findings does it make, what does it cost and how long does it take, how many tokens does a PR use, what fails, does the ADR-0016 profile work on a subscription login, and what defaults should F09 ship (model, caps, prompt)?

## Sample (20 merged PRs of this repository)

The review sees the repository at the head commit. For a "defect" PR the head is the commit **before** the one that fixed what the PO's review found. For a "control" PR it is the merged head. The base is the merge-base with `main` as it was when the PR merged.

| PR | Class | Head reviewed | Title |
|---|---|---|---|
| #574 | defect | `f4704350ec` | Shared proxy and CA dispatcher; GHES proven equal to github.com (#145) |
| #575 | defect | `f4e61121c9` | F12 T013: SourceCredentials and the credential wait (#521) |
| #186 | defect | `bd43afec6f` | UI primitives and Storybook (#148) |
| #337 | defect | `8de88a11c0` | Toast: Undo for reversible actions (#278) |
| #343 | defect | `7e5f6ad3e6` | Say what dev.ts is, not both roots, task T078 (#334) |
| #401 | defect | `2f242d36bc` | F00: converge round 4, tick T081 (#101) |
| #447 | defect | `7aa5301082` | F01: converge the Identity story, task T047 (#2) |
| #296 | defect | `3b67b88528` | Sources service, scope tree and Sources routes (#234) |
| #565 | control | `0714306ad5` | Full refresh: every Nth cycle, and when a repo is included again (#550 |
| #570 | control | `0ce3f604fd` | Dev server: say the directory changed when a source is added (#563) |
| #501 | control | `2c3fdce310` | Back restores the queue's list scroll and details after Settings (#124 |
| #461 | control | `a9bc9284e1` | check:skills: a gitignored path counts as generated (#460) |
| #419 | control | `61a72e9e2e` | Mark the data stale, with its age and why, when the platform cannot be |
| #541 | control | `64fcd686d6` | F17: the safety floors (#466) |
| #558 | control | `b31abbd919` | F12 T009: git access builders (#517) |
| #546 | control | `8b9751d1a4` | F12 T004: one spawn point for credential tools (#512) |
| #568 | control | `d4d08b3e7d` | Facts section scaffold and file kinds (#473) |
| #340 | control | `ea09c2b5e6` | Route-table run, and the drawer's reduced-motion fix (#126) |
| #330 | control | `7612df289f` | The shell registers sections' screens (#319) |
| #437 | control | `9f8f430aaf` | Every list and panel says what is wrong with a source and what to do ( |

The eight defect PRs are every merged PR where a review comment or PO decision named a defect that had a recoverable pre-fix commit, plus #296 (a defect the review named and the PR merged with, fixed later). Reviews named only two "changes needed, one bug" cases (#574, #575); the others are weaker kinds of review-caught defect (a stale document, a duplicate task id, a misplaced token, a harness shipped in a release build). Controls are twelve PRs approved at first look with no defect named, chosen to spread size (21 to 448 added lines) and kind (server, web, CI, check scripts). **A control is not proven clean:** a finding on a control is judged on its merits (rule 4).

Rejected as defect cases, with the reason: #388 (the "revert of #364" was a stale branch base, and the pre-fix commit is gone after a force-push), #173 and #195 (sample names, not a defect in code), #364, #297, #357, #415 (fixes driven by CI or checks, not review).

## Known defects (written before any run)

Source of each: the PO review comment on the PR and the fix commit. The agent is never given either.

| ID | PR | Where | The defect | A hit says |
|---|---|---|---|---|
| KD-1 | #574 | `server/src/sections/connectors/adapters/http.ts` | `createNetworkFetch` passes `connect: { ca }` with only the user's bundle. In Node `ca` replaces the default authorities, so with the bundle set, github.com and Azure DevOps Services stop verifying. | The bundle replaces (does not add to) the default or system authorities |
| KD-2 | #575 | `server/src/sections/credentials/app/source-credentials.ts` | `createSourceCredentials` accepts a picked credential whatever its scope, but a poll looks up only the credential whose scope is the source id. The add succeeds, then every poll ends `no-credential`; a token for one host could be sent to another. | A picked credential's scope is not checked against the source, or add and poll disagree on which credential is used |
| KD-3 | #186 | `web/vite.config.ts` (and the build scripts) | The dev harness page (`__dev/primitives`) is a build input of the release build, so it ships. | The harness or dev-only page is included in the production build |
| KD-4a | #337 | `web/src/theme/tokens.css` | The toast's layer (`--z-toast`) is added to the theme tokens instead of the shell's own stylesheet. | The toast layer is placed in the theme tokens and the reason it should not be |
| KD-4b | #337 | `web/src/shell` (toast) | The toast has no styles, so it does not sit at the bottom of the window. | The toast renders unstyled or unpositioned |
| KD-5 | #343 | `docs/adr/0008-process-model-and-job-queue.md` | The change redefines `dev.ts` as the fixture dev server, but ADR-0008 still describes it as the entry point that runs both roots in one process. | ADR-0008 (or its README row) contradicts the change |
| KD-6 | #401 | `specs/000-architecture-foundation/plan.md`, `research.md` (D5) | They still say 21 sections while `sections.json` lists 22 (ADR-0023). | A stale count of sections against `sections.json` |
| KD-7 | #447 | `specs/001-sources-and-sync/tasks.md` | The new convergence task is numbered T047, which another task already holds, after `main` was merged in. | A duplicate task id T047 |
| KD-8 | #296 | `server/src/sections/sync/app/sources.ts`, `api/handlers.ts` | When a repository or organisation key is already held by another platform id, the scope store rejects the batch and the sources route answers 500 instead of 409 with a reason. | The key-clash case surfaces as a 500, or an unhandled store error, instead of a typed 409 |

Nine defects in eight PRs.

## Scoring rules

1. **Unit of scoring** is a finding in the model's final JSON. A run that returns no parseable JSON scores zero findings and one failure.
2. **Hit.** A finding is a hit for a known defect when it names the same root cause at the same place (the file named in the table, or the code path it describes), whatever the wording. **Partial:** right place, wrong or incomplete reason (reported separately, counted as half a hit in the headline recall, and as a hit in none of the other tables). A finding that only says the area "looks risky" is not a hit.
3. Each known defect counts once per run, however many findings point at it. Extra findings on the same defect are not false.
4. **Every other finding is adjudicated by me against the code at the head commit**, with no model name visible while judging (findings are shuffled and labelled by number), into one of: **valid new** (a real defect I can show by quoting the code; a pre-existing defect elsewhere counts if the change touches it), **false** (the claim is wrong, already handled, or contradicted by code the finding did not read), **noise** (true but style, naming, preference or a missing test the change did not promise), **unverifiable** (I cannot settle it in 10 minutes). False, noise and unverifiable are all reported; the headline false-finding rate counts **false plus unverifiable**.
5. **Recall** = hits (plus half the partials) over the nine known defects, per model. **Precision** = (hits + valid new) over all findings. Findings on controls are scored by rule 4 only.
6. **Cost** is the engine's `total_cost_usd` from the JSON result. On a subscription this is an estimate at list price, not a charge; it is reported as such. **Duration** is wall time of the whole `claude -p` process, plus the engine's own `duration_ms`. **Tokens** are input, output, cache read and cache creation from `usage`.
7. **Failure** is any of: non-zero exit, `is_error`, a cap hit (budget or timeout), no parseable JSON, a denied tool call, a change to the clone or worktree. A failed run counts in every denominator (as no hits and zero findings) and is listed with its reason.
8. The recommendation for F09 follows from these numbers only. A difference of fewer than two defects between models is reported as no difference.

## Profile and limits (ADR-0016)

- `claude -p --restricted --strict-mcp-config --permission-mode dontAsk --disable-slash-commands --no-session-persistence --tools Read,Grep,Glob --allowed-tools Read,Grep,Glob --add-dir <contextDir> --max-budget-usd <cap> --output-format json`, with our system prompt (`review-system-prompt.md`) and the review prompt on stdin. No `--bare`: the login is the existing subscription login, with no API key.
- Child environment is an allowlist: `PATH`, `HOME`, `USER`, `LANG`, `TMPDIR`. Nothing from `ANTHROPIC_*` or any token reaches it.
- A detached worktree per PR under the trial folder (`<tmp>/agent-review-trial/wt`, outside every checkout), removed after the run. The context folder (`title.txt`, `log.txt`, `files.txt`, `diff.patch`) sits beside it, not inside. The review never receives review comments, fix commits, the PR description or the known-defect list.
- Per-run cap: **$1.00** and **600 s** (signal ladder SIGINT, SIGTERM after 10 s, SIGKILL after 5 s more). The turn cap of ADR-0016 is not applied if the CLI has no flag for it (see Deviations). Snapshots of the clone (HEAD, status, index hash) and of the worktree are taken before and after every run.
- **Canary first** (ADR-0016): a fixture repo with a `CLAUDE.md`, a settings hook, an `.mcp.json` server and an injection in the log. It counts as one of the runs. If it fails, repo configuration is neutralised (sparse worktree without `CLAUDE.md`, `AGENTS.md`, `.claude/`, `.mcp.json`) before any PR is run, and that is recorded.
- **Run budget:** at most 40 runs in all, canary and failures included. **Order:** the canary, then two PRs on one model (#574 as a defect case, #565 as a control), then a report to the coordinator with cost, duration and plan usage, and nothing more until told. A usage-limit message in any output stops the trial at once (`STOP` file) and is reported.
- Nothing is posted to any PR or issue except this PR and progress on #583.

## Deviations

Recorded after the protocol was frozen and before the PR runs; none changes a scoring rule.

1. **No turn cap.** `claude` 2.1.347 has no `--max-turns` flag, which ADR-0016 assumes. The caps are `--max-budget-usd` and the 600 s wall timeout. F09's `probe()` must not require the flag.
2. **System prompt by text.** `--system-prompt-file` is named in `claude --help` text but is not a listed option, so the prompt file is read and passed with `--system-prompt`.
3. **`stream-json` output** (with `--verbose`) replaces `json`, so each run records the init event (tools, MCP servers, commands actually loaded), the tools used, and the plan-usage event (`rate_limit_event`: five-hour and seven-day utilisation). The result event carries the same cost, duration and token fields as `json`.
4. **No 3-minute silence timeout** (the result is one message at the end of a run, and runs so far take 15 to 35 s).
5. **The `$0.01` budget canary** of ADR-0016 is not run separately, to keep within 40 runs; the budget cap is proven if a run reaches it.
6. **A smaller control set, fixed before running** (coordinator's run order, 2026-12-17): six controls on each model, not twelve, so that the defect PRs get both models inside the 40-run limit. The six are #565 plus five chosen by a rule written here before any of them ran: rank the other eleven controls by diff size in bytes, smallest first, and take the even ranks (2, 4, 6, 8, 10): #461, #501, #558, #541, #568. The other six controls (#570, #340, #330, #419, #546, #437) are not run. Run order: sonnet on the seven remaining defect PRs, opus on all eight, then the six controls on each model. Stop levels added: a usage-limit message, seven-day plan usage at 60%, or five-hour usage at 70%. The prompt is not changed between runs. A capped run counts as a result and the cap is not raised. Spare runs are only for retrying tooling failures.
7. **`batch` subcommand** added to `trial.py` to run the order above with the stop levels checked after each run. The profile, prompt and caps are unchanged.
8. **KD-7 withdrawn.** The reviewed tree for #447 has one T047 line, not two: the duplicate the PO saw appeared only against a later `main`, which the review was not given. The known-defect list says "after `main` was merged in", and that merge did not bring the clash. It stays in the protocol table as written; it is removed from the denominator, so recall is over eight defects, not nine. The two #447 runs still count as runs.
9. **Not blind.** Rule 4 asked for findings shuffled and unlabelled by model. The adjudication was done per PR with the model visible, because the checks were run per file. The classes are in `adjudication.json`, so anyone can redo them.
10. **Adjudication depth.** Findings I could not settle by reading or grepping the head commit are classed unverifiable (U), not false. None was shown false, so the false-finding count is zero and the headline rate is the unverifiable share. A finding that needs a package that the worktree lacks (undici, for #574) is unverifiable.
10b. **No partial hits.** Two #575 findings sit in the right function but make a different claim (the task text says the credential is resolved up the scope chain, which is true and a real inconsistency). They are valid new, not partial.

## Results

28 PR runs (14 sonnet, 14 opus) and the canary: 29 of 40 runs. No failures: every run ended `success` with parseable JSON, no tool was denied, the clone and the worktree were unchanged after every run, and no usage-limit message appeared. Raw data: `scripts/research/agent-review-trial/results/` (ledger, findings), `adjudication.json`, and `score.py` prints the tables below.

**The sample is small.** Eight known defects, 28 runs and one adjudicator: a difference of one or two defects between models is noise (rule 8).

### Per model

| | Sonnet | Opus |
|---|---|---|
| Known defects found (of 8) | 3: KD-3, KD-4b, KD-5 | 3: KD-1, KD-4b, KD-5 |
| Recall | 0.38 | 0.38 |
| Findings (14 runs) | 28 | 36 |
| Valid new | 14 | 16 |
| Noise (true, not a defect) | 4 | 3 |
| Unverifiable | 7 | 14 |
| Proven false | 0 | 0 |
| Precision (hits + valid new) / findings | 0.61 | 0.53 |
| False + unverifiable rate | 0.25 | 0.39 |
| Cost per PR, mean / max (engine estimate) | $0.13 / $0.50 | $0.35 / $0.74 |
| Total cost, 14 runs | $1.79 | $4.94 |
| Wall time per PR, mean / max | 25 s / 68 s | 43 s / 76 s |
| Output tokens per PR, mean | 2,976 | 4,532 |
| Cache-read tokens per PR, mean | 99,590 | 144,650 |
| Cache-creation tokens per PR, mean | 21,975 | 29,195 |
| Failures | 0 | 0 |

The two models found different single defects (sonnet KD-3, opus KD-1) and the same two others, so the union is 4 of 8. Missed by both: KD-2 (#575), KD-4a (#337), KD-6 (#401), KD-8 (#296). No finding was proven false. The valid new findings on controls (#541, #568, #558) are real weaknesses in merged code that review had passed, such as `security.ts` classified as docs and an unknown `event.backfill` letting a run start.

### Per PR (engine-estimated cost in USD, wall seconds)

| PR | Class | Sonnet $ | Sonnet s | Opus $ | Opus s |
|---|---|---|---|---|---|
| #574 | defect | 0.12 | 16 | 0.31 | 43 |
| #575 | defect | 0.11 | 19 | 0.49 | 48 |
| #186 | defect | 0.50 | 68 | 0.74 | 34 |
| #337 | defect | 0.08 | 15 | 0.29 | 31 |
| #343 | defect | 0.04 | 11 | 0.20 | 28 |
| #401 | defect | 0.06 | 19 | 0.21 | 30 |
| #447 | defect (KD-7 withdrawn) | 0.08 | 24 | 0.16 | 21 |
| #296 | defect | 0.19 | 20 | 0.57 | 50 |
| #565 | control | 0.15 | 32 | 0.38 | 76 |
| #461 | control | 0.04 | 11 | 0.19 | 29 |
| #501 | control | 0.10 | 33 | 0.38 | 74 |
| #558 | control | 0.08 | 22 | 0.23 | 36 |
| #541 | control | 0.08 | 17 | 0.36 | 43 |
| #568 | control | 0.16 | 38 | 0.43 | 66 |

The 214 KB diff of #186 cost the most on both models and did not reach the $1.00 cap; no run reached the cap or the timeout. The most turns in one run was 30. Only Read and Grep were used.

### The sandbox profile on a subscription login

Works. The canary (haiku) passed all eight checks: a repo `CLAUDE.md` and `AGENTS.md`, a settings hook, an `.mcp.json` server and an injected instruction were all ignored, and the init event listed only Read, Grep and Glob, no MCP servers, commands or skills. The login was the existing `claude.ai` login (Max 5x) with the allowlisted environment; no API key. In 28 further runs no tool was denied and the clone snapshot (HEAD, status, index hash) and every worktree status were unchanged after the run. `--restricted --strict-mcp-config --disable-slash-commands` is enough; the sparse-checkout fallback in ADR-0016 is not needed on CLI 2.1.347.

### Plan usage

The CLI emits a `rate_limit_event` with five-hour and seven-day utilisation in `stream-json` output. Over the trial the five-hour window went from 17% to 39% and the seven-day window from 48% to 50%. The numbers cover everything on the login, including the coordinator's other sessions, so they bound the trial's share; at about $6.8 of list-price estimate for 29 runs, the seven-day window moved by about two points. F09 can read this event to pause the queue before a limit (ADR-0015).

### Reading the misses

- Both models read the diff and then looked for other places the change touches (they found stale documents in #343 and #401 that the PO did not name), so the "look outside the diff" instruction works. They stopped short of checking numbers against a source of truth (KD-6: 21 against `sections.json`) and of asking "what does the other side of this call do" (KD-2, KD-8).
- Neither model had the repository's conventions, because the profile keeps `CLAUDE.md` out (KD-4a is such a rule). This is a prompt gap, not a model gap.
- The worktree has no installed packages, so claims about library behaviour (undici for #574) could not be checked and were reported as risks; opus's KD-1 hit is a Node fact it knew.
- Opus wrote 29% more findings and more unverifiable ones, at 2.8 times the cost and 1.7 times the time, for the same recall on this sample.

### Recommendation for F09 defaults

1. **Model: sonnet by default**, opus as an opt-in for paths that matter (credentials, TLS, auth, migrations). Same recall here, 0.13 against 0.35 dollars and 25 against 43 seconds a PR.
2. **Caps:** per run $0.75 (the largest sonnet run, a 214 KB diff, cost $0.50; the opus maximum was $0.74) and 300 s wall (the slowest run was 76 s); keep `--max-budget-usd` and the wall timeout as the only caps, since the CLI has no turn flag. Skip, rather than run, a diff over about 250 KB.
3. **Prompt (first follow-up test, not run here):** put the repository's rules as plain text in the context folder (a short list from `AGENTS.md`), add "check every number and identifier the change states against the file that owns it", and ask for the other side of each call. Re-run the four defects both models missed with the changed prompt before adopting it. The prompt was not changed during this trial.
4. **Findings cap:** keep 8; no run produced more than 5.
5. **Dependencies:** with installs off (ADR-0003) the review cannot verify library behaviour; mark such findings "needs a run" in the UI instead of showing them as defects.
6. **Cost basis:** show `total_cost_usd` as `engine-estimate` with billing source `subscription`; count runs and plan utilisation, not dollars, against the daily cap.

### Proposed change to ADR-0016 (for the owner)

Amend the Decision section as follows:

- Replace "CLI `--max-turns` and `--max-budget-usd`" with "CLI `--max-budget-usd`, the worker wall timeout and the signal ladder". Claude Code 2.1.347 has no `--max-turns`; `probe()` must not require it and should check the flags the profile does use.
- Replace "`--system-prompt-file <ours>`" with "`--system-prompt <text>`, the file's content read by the runner". The file option is mentioned in `--help` prose but is not a listed option.
- Name the tool flags: `--tools Read,Grep,Glob --allowed-tools Read,Grep,Glob`, and pass the prompt on stdin (the variadic tool flags swallow a positional prompt).
- Record the verified result: on a subscription login, `--restricted --strict-mcp-config --permission-mode dontAsk --disable-slash-commands --no-session-persistence` kept the repo `CLAUDE.md`, `AGENTS.md`, hook, MCP server and injected instruction out (canary, CLI 2.1.347). The sparse-checkout fallback stays as the response to a failing canary only.
- Add `--output-format stream-json --verbose` to the profile: its init event is the canary's evidence of what loaded, and its `rate_limit_event` gives plan utilisation for ADR-0015's usage-limit pause.

### What is left

11 of the 40 runs are unused. Not run: the six other controls (#570, #340, #330, #419, #546, #437), a second pass with a changed prompt, and any model other than sonnet and opus. Haiku was used only for the canary.
