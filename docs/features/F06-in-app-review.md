# F06 In-app review

**Epic:** [#7](https://github.com/wdonaldson/pr-review-dash/issues/7)

- Milestone: M2
- Status: Specified
- Prototype: Review mode (press `enter` on a PR)

## Problem

Switching to the native UI for every review costs time and context. GitHub's "changes since your last review" breaks on force-push, and viewed marks don't reset reliably when a file changes.

## User stories

- As a reviewer, I read the diff, comment on lines, collect draft comments and submit one review, without leaving the app.
- As a reviewer coming back to a PR, I see only what changed since my last review, even after a force-push.
- As a reviewer of a 1,000-file agent PR, the diff stays fast and shows the riskiest files first.

## Behaviour

- **Layout**: the queue on the left (Focus or Full queue, matching the tab you came from), the diff in the centre, actions and conversations on the right.
- **Diff**: split by file, with file chips, a "viewed" checkbox per file, `[`/`]` for previous and next file, and `v` to mark a file viewed. Virtualized rendering. Large PRs load the files the AI ranked riskiest first and stream the rest.
- **Since my last review**:
  - ADO: compare iterations, from the last one the user reviewed to the latest.
  - GitHub: store the head SHA at each review, then use `git range-diff` (or compare file contents) to find changed files. Force-pushes are handled by comparing content.
  - A file the user marked viewed reopens if it changes.
- **Comments**: hover a line and press `+`, or press `c`, to open a composer. The composer is a multi-line editor (at least 110 px tall, resizable) with Markdown, @mentions and suggestion blocks. "Add to review" makes a draft; "Comment now" posts at once.
- **Submit review**: a review editor at least 170 px tall, with:
  - a formatting toolbar: bold, italic, code, link, list, @mention, suggestion;
  - a Bigger toggle (about half the screen);
  - the draft count;
  - Comment, Request changes and Approve. ADO votes map to these, plus "approve with suggestions" and "wait for author" in a menu.
  - **Approve unlocks only when every changed file is marked viewed** (`v`). The note under the buttons counts what is left. Request changes and Approve confirm before posting ([F05](F05-merge-readiness-and-actions.md)); a line under the editor says where Comment posts and who sees it.
  - AI suggestions in the conversation list are labelled "AI suggestion · may be wrong · not posted" and take private feedback: Useful, Wrong, Noise ([F09](F09-agentic-review.md)).

  `⌘↵` posts as a comment.
- **Drafts and unsent text** are saved in SQLite as you type and survive re-renders, restarts and switching PRs.
- After submitting, the next PR in the current list opens.

## Acceptance criteria

- [ ] On fixture PRs for both platforms, line comments and drafts post as one review with the chosen vote.
- [ ] After a force-push fixture, "Since your review" shows exactly the files whose content changed.
- [ ] Viewed marks persist across restarts and reset when the file changes.
- [ ] A 2,000-file fixture PR opens in under 2 seconds and scrolls at 60 fps on a 2020-era laptop.
- [ ] Unsent text in any editor survives a background sync and an app restart.
- [ ] Open in source is shown in the review header and the review box.

## Out of scope

Full syntax-aware semantic diff; editing code in the app.
