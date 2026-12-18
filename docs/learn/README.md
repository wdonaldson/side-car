# Interactive walkthrough

[review-queue.html](review-queue.html) is a clickable version of PR Review Dash with sample data (a made-up company, "contoso", on GitHub and Azure DevOps). It has no backend and needs no network access. Download it and open it in any browser.

Use it to:
- **learn the review workflow** before you use the real app. The [onboarding guide](../onboarding.md) walks through it screen by screen;
- **try ideas and give feedback** on the design. It is the visual reference for the [features](../features/README.md): each epic carries screenshots from it (`docs/visuals/`). Where a picture and an acceptance criterion differ, the criterion wins.

Nothing you click here reaches GitHub or Azure DevOps. Votes, comments and merges only change the sample data in your browser tab, and reloading resets everything.

The [glossary](glossary.md) lists the one name each action and place has, so the words in the walkthrough, the app and the docs agree.

## Things to try

| Try this | Where | What it teaches |
|---|---|---|
| Read the **Critical** section, then click the reason blocks above **Other items** to filter, and open "Why is this here?" on a card | Focus | What needs you first, and why each PR is yours |
| Press `j`/`k` to move, `enter` to open, `s` to snooze, `d` for "Not me" | Focus | Working through your list from the keyboard, and handing on what isn't yours |
| Try to approve before viewing every file, then press `v` on each file and approve | Review | An approval means you read the change |
| Look at an AI finding: "may be wrong", the acted-on rate, and Useful / Wrong / Noise | Review | AI is advisory |
| Select a few low-risk PRs and pick Approve in the bulk panel | Full queue | Why most PRs can't be bulk-approved, and the skip reasons |
| Turn on "Advanced" in the scope tree, then open billing-api | Settings | How Global, source, project and repo settings combine |
| Read the coverage line and tiles | Team health | What the team numbers mean and where they come from |
| Open History, filter by outcome and source, search a title, open a row | Full queue → History | Finding what you reviewed, said and what the AI found, on a closed PR you cannot change |
| Open a PR's details and read **Ranking and provenance** on an agent PR, an agent PR with no owner and a PR that touches auth or CI | Focus or Full queue | Who wrote a PR, who is accountable for it, and which rule set its risk |
| Click the (i) in the header | About | That the platforms stay the systems of record and this app is a helper |

A new agent PR arrives about 20 seconds after load and is reviewed by the local agent. Click "Synced" to make it arrive now.

## Deep links

The docs link straight to a screen by adding a `#` fragment to the file's address:

| Fragment | Opens |
|---|---|
| `#tab=focus` | Focus (the default) |
| `#why=1` | Focus with the first "Why is this here?" open |
| `#menu=s1` | Focus with the snooze menu open on PR 1 |
| `#review=2` | Review mode on PR 2 |
| `#review=2&viewall=1&modal=approve` | The approve confirmation, after every file is viewed |
| `#tab=queue` or `#view=fast` | Full queue, optionally on one view |
| `#bulk=5,6,7,2&act=approve` | The bulk approve check for those PRs |
| `#tab=settings&scope=global&stab=focus` | A Settings tab at a scope (`&adv=1` shows all levels) |
| `#tab=health` | Team health |
| `#sel=4` | Full queue with PR 4 selected |
| `#view=history` | History: closed PRs you took part in (`&hsel=5` selects one, `&hout=done\|dropped`, `&hsrc=gh\|ado`, `&hrepo=<repo>`, `&hdays=7\|30\|90`, `&hq=<title text>` filter it) |
| `#tab=about` | About: what the tool is and is not, version, data folder, sources, engines, licence |
| `#ff=owner` | Focus filtered to one reason (`requested`, `raised`, `owner`, `mention`, `mine`) |
| `#away=1` | Focus in away mode |
| `#theme=dark` | Dark theme (`light`, `dark`, `system`) |
| `#brand=contoso` | The sample client brand pack |
| `#tab=settings&stab=criteria&crit=fast` | Settings → Views and criteria for one view |
| `#state=offline` | A system state: `loading`, `offline`, `rate`, `partial`, `cred`, `error`, `empty` |
| `#q=billing` | The queue filtered by search text |
| `#detail=1` | On a phone, the PR detail page for the selected PR |
| `#at=text:Conversations` | Scroll to the first heading containing that text (or `#at=<css selector>`); opens a collapsed section |

The spec visuals in `docs/visuals/` are taken from these links by `scripts/shoot-visuals.sh`; each feature's `shots.tsv` lists them.

## Keeping it current

When a change alters what users see, update the walkthrough in the same PR and re-take the screenshots in [img/](img/) that show it:

```sh
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
"$CHROME" --headless=new --hide-scrollbars --window-size=1440,900 --virtual-time-budget=1500 \
  --screenshot=docs/learn/img/01-focus.png "file://$PWD/docs/learn/review-queue.html#tab=focus"
```
