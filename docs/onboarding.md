# Onboarding: reviewing pull requests with PR Review Dash

This guide is for anyone new to code review, to Azure DevOps or GitHub pull requests, or to this app. Every screenshot comes from the [interactive walkthrough](learn/README.md), so you can click along with sample data while you read. Nothing in the walkthrough reaches a real repo.

## 1. What a review is for

A pull request (PR) asks to merge a change into a shared branch. Your review answers one question: **should this change go in as it is?** To answer it you:
- read what changed and why (the description and the linked work item);
- check it does what it says, doesn't break anything nearby, and fits how the code is written;
- say what you found, as comments on lines or on the whole PR.

You don't have to be an expert in the area. "I don't understand this part, can you explain?" is a useful review comment.

### The three answers

| Answer | Meaning | Use it when |
|---|---|---|
| **Comment** | Feedback, no verdict | You have questions or notes but aren't ready to say yes or no |
| **Request changes** | "Not yet" | Something must change before this merges. The author is notified and, on most repos, the PR is blocked until you look again |
| **Approve** | "Yes, as it is" | You read every changed file and you're happy for it to merge. Your name goes on it |

Azure DevOps calls these votes and adds two more: **Approve with suggestions** (yes, with optional notes) and **Wait for author** (a softer "not yet").

### Words you'll see

| Term | Meaning |
|---|---|
| **Requested reviewer** | Someone asked you, by name or through your team, to review this PR |
| **Code owner** (GitHub) / **required reviewer** (Azure DevOps) | A rule says someone who owns these files must approve. If you're listed, the PR can't merge without you or your group |
| **Checks** / **pipelines** | Automated builds and tests. Green means they passed. Don't approve while required checks fail |
| **Merge conflict** | The PR and the target branch changed the same lines. The author must fix it |
| **Stack** | A series of PRs built on each other. The first one blocks the rest |
| **Auto-merge** (GitHub) / **auto-complete** (Azure DevOps) | The PR merges by itself once approvals and checks pass |
| **Agent-authored** | A coding agent (for example Claude Code) wrote the PR for a person, shown as "for <name>". That person is accountable for it |
| **Accountable person** | The person a PR's agent works for. The card says "for <name>". When nobody is known, the card shows "No owner" |
| **Risk rule** | The rule that gave a PR its risk level. The card shows "High risk: <rule name>"; the details name the rule and the changed file it matched on |
| **p75** | The time within which 75% of PRs got a first review. Used for team trends, never for individuals |

## 2. Focus: your list

![Focus view](learn/img/01-focus.png)

[Open in the walkthrough](learn/review-queue.html#tab=focus)

Focus shows **only PRs that need you**, in two sections:
- **Critical** at the top: the few things that shouldn't wait (see below).
- **Other items that need you** below it. The five coloured blocks above that list are its filters: click one (or press `1`–`5`) to show only that reason, and click it again to show everything. They stay at the top while you scroll.

The five reasons are:
1. **Review requested**: you were asked to review it.
2. **Raised by auto-review**: your local AI review found something above your threshold. Treat it as a pointer, not a verdict.
3. **You own these paths**: it changes files you own.
4. **Mentioned**: someone @mentioned you and is waiting for an answer.
5. **Your PRs**: your own PRs that need something from you (replies, failing checks, conflicts, ready to merge).

The line under the title shows how many reviews you have **in progress** against your limit, and any **follow-ups you promised**.

### Critical: immediate action required

This section holds the few things that shouldn't wait: a PR linked to an incident, a hotfix, a high-severity finding on a high-risk change, a PR blocking others, a PR waiting on you for days, or access about to expire. It never rotates or animates; it changes only when something starts or stops meeting the criteria, which you can tune in Settings → Focus and urgency. A PR listed here isn't repeated under Other. If more than five things are critical, the app says the criteria are too loose.

### Why is this here?

![Why is this here? panel](learn/img/02-why-here.png)

[Open in the walkthrough](learn/review-queue.html#why=1)

Every card can explain itself: who requested you, which rule raised it, which ownership rule matched, what made it urgent, what drove its rank, and which settings apply. If a reason looks wrong, the settings link takes you to the rule that caused it.

### Snooze and "Not me"

![Snooze menu](learn/img/03-snooze.png)

- **Snooze** (`s`) hides a PR until something changes: the author pushes, checks pass, someone replies, or a time you choose. Bot and pipeline comments never wake it.
- **Not me** (`d`) is for PRs that shouldn't be yours: hand it to the teammate with the lowest load, decline it ("not my area"), ask someone to pair with you, or set a reminder to follow up. Each of these tells the author, so they aren't left waiting.

Use the keyboard to move through the list: `j`/`k` to move, `enter` to open.

## 3. Reviewing a PR

![Review mode](learn/img/04-review.png)

[Open in the walkthrough](learn/review-queue.html#review=2)

- **Left**: your list, so `j`/`k` goes to the next PR.
- **Middle**: the diff. "Since your review" shows only what changed since you last looked, even after a force-push. Press `v` to mark a file viewed, and `[`/`]` to move between files. Hover a line and press `+` to comment on it.
- **Right**: your review (summary, Comment, Request changes, Approve), then every conversation on the PR in one list, then the AI review and merge readiness.

### Ranking and provenance: who wrote it, who owns it, how risky it is

In the details of a PR, the **Ranking and provenance** section answers three questions in plain words. None of them is guessed.

- **Who wrote it.** Each PR is "human", "agent", "bot" or "not known". The app calls it an agent only when a detection rule says so: the author's account, a `Co-Authored-By: Claude` line at the end of a commit message, a branch prefix such as `claude/`, or an `agent` label. It calls it human only when every rule was checked and none matched. When the app could not read what it needed (for example a commit message the platform cut short), it says "author type not known", not "human".
- **Who owns it.** For an agent PR, the person it was written for is accountable: the account that opened it if that is a person, otherwise the first person assigned to it. The card says "for <name>". With no such person it shows a "No owner" tag, and the details say "no owner". On Azure DevOps there are no assignees, so a PR opened by a service account shows "No owner" unless the account is a person. When the platform has not been read yet, the details say "owner not known yet", and nobody is named in the meantime.
- **How risky it is.** The risk level is the highest of the risk rules that match the PR, so a low rule listed first never hides a high one. The card shows "High risk: <rule name>". The details show **Risk rule** (which rule set the level) and **Matched path** (the first changed file the rule matched on; "unknown" when the rule matched on something that is not a file, such as a CI or install-script change, and no path rule matched too). When a rule that could have set a higher level could not be checked, the level is "Risk unknown" and the details say which fact was missing. A PR no rule matches is "Risk unknown", never "low".

The rules are items of the criteria collection and can be read and changed in Settings: see the [criteria guide](criteria-guide.md) and the [catalogue of facts](criteria-facts.md). No AI model takes part in any of these answers.

### Approve unlocks when you've read it

Approve stays off until you've **viewed every changed file**. That holds at every risk level, including for small PRs. The note under the buttons says how many files are left. An approval is tied to the commit you read; if the author pushes again, look again.

![Approve confirmation](learn/img/05-approve-confirm.png)

[Open in the walkthrough](learn/review-queue.html#review=2&viewall=1&modal=approve)

Before anything is posted, a confirmation says **what will happen, who sees it, and whether it can be undone**. That applies to votes, merges, nudges, reviewer changes and posted AI findings. Comments and replies show a one-line note instead ("Posts to GitHub as you").

### AI suggestions

The AI review runs on your machine in a separate copy of the repo. Its findings appear in the conversation list as **"AI suggestion · may be wrong · not posted"**. For each one:
- check the code yourself before acting on it;
- post it (as your own comment) only if you agree;
- mark it **Useful**, **Wrong** or **Noise**. Only you see this feedback. It shows how good each model and prompt is on your code.

"No findings" means the AI found nothing. It does **not** mean the PR is safe. "Skipped" means it never ran, for example because a spend limit was reached.

## 4. Full queue and bulk actions

![Full queue](learn/img/06-queue.png)

[Open in the walkthrough](learn/review-queue.html#tab=queue)

Full queue is every open PR across GitHub and Azure DevOps, ranked, with views, grouping (`g`) and bulk actions. Most people start in Focus and come here to triage or look for something specific.

![Bulk approve check](learn/img/07-bulk-approve.png)

[Open in the walkthrough](learn/review-queue.html#bulk=5,6,7,2&act=approve)

Bulk actions run only on the PRs they apply to, and list the rest with the reason. **Bulk approve is deliberately narrow**: human-authored, low risk, every file viewed, no new install scripts, dependencies or CI changes, and at most five at once. Agent-authored PRs are always approved one at a time.

## 5. Settings

![Settings: Focus and urgency](learn/img/08-settings-focus.png)

[Open in the walkthrough](learn/review-queue.html#tab=settings&scope=global&stab=focus)

Settings start at **Global** and apply everywhere. Pick a repo in the tree to change something for that repo only; every value shows whether it is inherited or overridden there. Turn on **Advanced** to see the source and org/project levels too.

![Settings: a repo's review agent](learn/img/09-settings-repo.png)

[Open in the walkthrough](learn/review-queue.html#tab=settings&scope=ado-eng/Billing/billing-api&stab=agent)

Notifications start quiet: a **morning digest** is on, and real-time alerts are off until you turn them on.

## 6. Team health (for leads)

![Team health](learn/img/10-health.png)

[Open in the walkthrough](learn/review-queue.html#tab=health)

Team-level numbers only, never per person. The coverage line says which repos and teams the numbers include. Speed numbers sit next to quality numbers, so a faster queue can't hide skimming.

## Behind a company network

GitHub and Azure DevOps are reached over HTTPS from your machine, with a token for the API. For GitHub, a token is the only way in: its API does not accept SSH keys, which are for `git` only. Add the token by file path or keychain reference, never by pasting it. (A source whose token needs your organisation's single sign-on says so: authorise the token for the organisation at the address shown, then sync again.)

Set these in the environment of the service (the shell that starts it, or its service definition):

| Variable | Meaning |
|---|---|
| `HTTPS_PROXY` | The proxy for `https://` hosts, for example `http://proxy.contoso.test:3128`. A login can be in the URL (`http://user:pass@proxy:3128`); it goes to the proxy only and never into a log. |
| `HTTP_PROXY` | The same, for `http://` hosts (only this machine's, since a token must not cross a network in the clear). |
| `NO_PROXY` | Hosts that skip the proxy: names, `.suffix` or `*.suffix`, with an optional `:port`; `*` for all. |
| `PRDASH_CA_BUNDLE` | The path of a PEM file of the certificate authorities to trust, in addition to the usual ones. For a GitHub Enterprise Server or Azure DevOps Server whose certificate your organisation's authority signed. |

If a proxy URL is not valid, or the CA file cannot be read, the service does not start and says which. A host that is unreachable is shown as "could not be reached" on its source, and the app keeps working from its cache.

If your organisation restricts which addresses may call the platform (an IP allow-list), the machine that runs this app must be on it: the platform answers a request from any other address with a 403, shown as "no access". Ask your platform admin to add your machine's, or your VPN's, address.

## Getting help

- Stuck on a PR? Use **Not me → Ask for help**, or comment with your question. Asking is part of reviewing.
- Something in the app is confusing? Open an issue with the `area:ui` label and say what you expected.
