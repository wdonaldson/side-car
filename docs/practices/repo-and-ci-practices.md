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

The app supports these practices directly: risk tiers ([F04](https://github.com/wdonaldson/pr-review-dash/issues/5)), the fast path and bulk actions ([F08](https://github.com/wdonaldson/pr-review-dash/issues/9)), the urgency criteria ([F03](https://github.com/wdonaldson/pr-review-dash/issues/4)) and Team health ([F14](https://github.com/wdonaldson/pr-review-dash/issues/15)).
