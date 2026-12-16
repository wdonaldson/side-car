# F07 Conversations

**Epic:** [#8](https://github.com/wdonaldson/pr-review-dash/issues/8)

- Milestone: M2
- Status: Specified
- Prototype: Review mode → Conversations; Full queue → "Replies waiting on me"

## Problem

Line comments, PR comments, pipeline messages and AI suggestions are spread around the native UIs. Replies waiting on you are easy to miss.

## User stories

- As a reviewer or author, I see every thread on a PR in one list, filtered to what's waiting on me.
- As anyone, I see every thread across every PR that is waiting on my answer, and reply in place.

## Behaviour

- **One list per PR** with:
  - human line comments, PR-level comments, pipeline and bot messages, AI suggestions and your drafts;
  - filters: Waiting on you, Unresolved, AI, All;
  - order: drafts, then waiting on you, then open, then AI suggestions, then info, then resolved.
- A thread shows its location (click to jump to the line in the diff), the line of code it refers to, its comments and its state: waiting on you, waiting on author, waiting on reviewer, resolved, AI suggestion not posted, or draft.
- **Whose turn**: a thread is waiting on you if you are the author and the last comment is from someone else, or you are a reviewer and the author has replied since your last comment.
- **Reply** is a growing text area, with `⌘↵` to send, plus Resolve and Reopen. Unsent replies are kept.
- **Replies waiting on me** (a Full queue view) lists threads grouped by PR, with reply in place and "Open review".
- AI suggestions: Post to PR, Dismiss (counted in the noise rate), and Ask about this (Later).

## Acceptance criteria

- [ ] Thread lists match the platform for every fixture PR (counts by state).
- [ ] Waiting-on-me is computed correctly for the author and reviewer cases.
- [ ] Reply, resolve and reopen post to the right thread on both platforms.
- [ ] Clicking a thread's location opens the diff at that line, even if the file was marked viewed.
