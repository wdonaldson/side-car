# Repo and CI/CD practices that cut review load

The app makes reviewing faster. These practices reduce how much there is to review, and they make the app's signals more accurate. Most apply to the repos your team reviews, not only to this one.

## 1. Gate PRs before anyone reviews them

- Require green build, test, lint and security checks before review is requested. Use rulesets or branch protection on GitHub, and build validation policies on Azure DevOps.
- Keep drafts out of queues until checks pass. Use draft PRs on GitHub and drafts on ADO.
- Require a linked issue or work item, and an accountable human on agent-authored PRs.

## 2. Let machines review what they can

- Run an AI pre-review in CI (PR-Agent or Claude), tuned for few, high-severity findings.
- Use formatters and linters that fix code, not comment on it. Style is never a review topic.
- Run secret scanning, dependency review and SAST as required checks.

## 3. Shape PRs to be cheap to review

- Set a size budget (for example 400 changed lines) and flag PRs over it. Ask for stacked PRs instead.
- Use PR templates that say what changed, why, how it was tested, and the risk.
- Agent PRs follow the same budget. Instruct agents to split their work.

## 4. Route by risk tier

- Define high, medium and low risk by path, in a CODEOWNERS file on GitHub and in required-reviewer policies by path on ADO.
- High risk: two reviewers, including a code owner. Low risk (docs, tests, dev dependencies): one reviewer, or the fast path.
- Auto-assign reviewers by load, using team review assignment on GitHub and auto-included reviewers on ADO.

## 5. Make merging cheap

- Turn on auto-merge (GitHub) and auto-complete (ADO), so approval is the last human step.
- Use a merge queue, or batched merges by area, to avoid rebase storms.
- Run expensive CI only after approval, with an `approved-for-ci` style gate.

## 6. Keep the queue clean

- Auto-close stale drafts and unowned agent PRs after N days, with a comment.
- Nudge stale PRs, at most once a day, only after the SLA, and not while the reviewer is active.
- Measure p75 time to first review and time in review per team, never per person.

The app supports these practices directly: risk tiers ([F04](https://github.com/wdonaldson/side-car/issues/5)), the fast path and bulk actions ([F08](https://github.com/wdonaldson/side-car/issues/9)), the urgency criteria ([F03](https://github.com/wdonaldson/side-car/issues/4)) and Team health ([F14](https://github.com/wdonaldson/side-car/issues/15)).

## 7. This repository's workflows

`.github/workflows/`, all pinned by full commit SHA with the version in a comment (Dependabot keeps them current), read-only `permissions:`, `pull_request` never `pull_request_target`, no secrets (the mocks need none). `npm run check:workflows` enforces those rules, and also parses every workflow as YAML, because GitHub refuses to load a file with a YAML error and then none of its checks report.

| Workflow | Runs | What |
|---|---|---|
| `ci.yml` job `gate` | every pull request and push to main, on ubuntu (the build is standardised on Chromium on Linux; see [known issues](../known-issues.md)) | `npm run ci:core`: lint, typecheck, every `check:*`, the unit tests of the touched sections and their dependants, which must finish inside the 90 s budget (`AFFECTED_ENFORCE`). On a push to main and on a merge-train pull request (head branch `train/*`) every project runs (`AFFECTED_ALL`), with no budget. `origin/main` is fetched (the contract check needs it). No browser. |
| `ci.yml` job `browser` | every pull request and push to main, in Chromium on ubuntu | the Storybook story tests and the Playwright projects (390, 768 and 1440 px) of the touched sections and their dependants in that browser (`npm run test:stories:affected`, `npm run e2e:affected`; 3 minutes each, enforced). Every story and every project on a push to main, on a `train/*` pull request, and when shared code changes (packages, `sections.json`, root config, the ui kit, server code outside a section). With `gate` this is `npm run ci` plus `npm run e2e` |
| `ci.yml` jobs `perf`, `visual` | main, a `train/*` pull request, and a pull request that carries the `approved-for-ci` label | `npm run perf` (the budgets in [quality-attributes](../architecture/quality-attributes.md)); visual snapshots in Chromium against Linux baselines, which the job generates and uploads when the repository has none |
| `ci.yml` job `full-tests` | push to main, and a `train/*` pull request | `npm test`, every project (the gate only runs the sections a change touches). A miss here, when the narrow run was green, is a wrong `dependsOn` in `sections.json` |
| `cross-browser.yml` | by hand only (Actions > cross-browser > Run workflow) | the gate and every test on Windows and macOS, and the story tests and e2e in Firefox and WebKit. Each failure becomes a `cross-browser` issue for the cross-browser pass |
| `pr-checks.yml` | pull request opened, edited, reopened or pushed to | title is `<summary> (#N)`, body says `Closes #N` or `Refs #N`; and a PR that changes section code names the task it delivers (`T012`) from a pulled `specs/<NNN>-*/tasks.md` with its issue (`spec-kit task`, `scripts/check-speckit.ts`). Another task's id in the text is a mention and is not judged. A PR that touches only docs, specs, skills, mocks, packages, scripts, CI or config passes, with a notice saying so. It reports on every pull request (even a Dependabot one, which passes without running it), so it can be required |
| `claim.yml` | pull request opened or edited | fails when a lower-numbered open PR names the same issue (the lowest wins) |

Vitest timeouts are stretched three times on Windows, whose runners are slower at SQLite, git and temp-directory work (#258); set `PRDASH_TEST_TIME_SCALE` (for example `2`) to stretch them further on any slow machine. The PM2 waits read the same variable.

Branch protection on `main` (a repository setting, set by the owner): require pull requests, require the status checks `gate (ubuntu-latest)`, `browser (chromium)`, `title and body`, `spec-kit task` and `lowest-numbered open PR wins` (since 2026-12-17 the build is standardised on Chromium on Linux, the owner's decision: GitHub's runner queue was holding approved PRs for hours. Windows, macOS, Firefox and WebKit run only in `cross-browser.yml`, and their defects wait as `cross-browser` issues for the cross-browser pass. Every workflow cancels a run that a newer push supersedes), do not require branches to be up to date (agents merge all day), block force pushes and deletions, and apply to administrators. Do not require `perf` or `visual`: they are skipped on a pull request without the label.
