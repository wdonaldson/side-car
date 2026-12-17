# Data Model: F03 Focus

**Spec**: [spec.md](spec.md) · **Plan**: [plan.md](plan.md)

Owner section: `focus` (tier 6). Every user-owned row carries `owner_id`; IDs are ULIDs from the F00 id helper; timestamps are UTC milliseconds. Nothing here stores a secret, a PR title, a comment or a finding: a row names a PR by its `pr_key` and nothing about its content. Tables are added by numbered migrations, each in the PR of the task that needs it, never ahead of it, and the SQLite adapters live in `server/src/sections/storage/adapters` behind a `FocusStateStore` contract (T003), as `directory` and `criteria` do.

## What Focus reads, and what it writes

Focus reads the Full queue's candidate PRs and scores (`ranking`), the criteria engine's matches and traces (`criteria`), the ownership, readiness and risk facts (`facts`), whose turn a thread is (`conversations`), reviews in progress (`review`), findings (`agent-runner`, as a count and a top finding), people, teams and load (`directory`), the expiring-credential alerts (`credentials`), the active-hours clock (`settings`) and the change-event log (`sync`, internal events). It writes only the four tables below and one internal event kind. **The Focus list itself has no table**: a Focus entry is a projection of those inputs, computed on read and after each change event (the scorer's rule, F02 D2). Focus holds no write port to a platform ([plan D7](plan.md#d7-focus-has-no-write-port)).

## `focus` (tier 6): local state

### `snooze`

| Column | Type | Constraint |
|---|---|---|
| `id` | text | PK, ULID |
| `owner_id` | text | NOT NULL, the principal |
| `pr_key` | text | NOT NULL; at most one active row per `(owner_id, pr_key)` (partial unique index where `woke_at IS NULL`) |
| `until_kind` | text | NOT NULL, one of `author-push`, `checks-pass`, `reply-to-me`, `for-hours`, `tomorrow` (the epic's five choices; `for-hours` is always 4) |
| `wake_at` | integer | the time it ends: set for `for-hours` (now plus 4 hours) and `tomorrow` (the next business day at `focus.morningHour` in the Global time zone); for `checks-pass` it is the fallback deadline, set to the next business day at `focus.morningHour` only when the PR has no required checks pending or none at all; null for `author-push` and `reply-to-me` |
| `base_head_sha` | text | the head the user saw; `author-push` wakes on a push that moves it |
| `since_seq` | integer | NOT NULL; the event-log `seq` at the click: only events after it can wake the row |
| `created_at` | integer | NOT NULL |
| `woke_at` | integer | null while the snooze holds |
| `woke_reason` | text | `event`, `time`, `fallback` (the checks never ran: the card says so), `undo`, `closed` (the PR merged or closed) |

Rules: a wake is decided by a pure function over the events after `since_seq` and the clock; a comment by an account whose kind is `bot` or `service` (the neutral model's `AccountKind`) never wakes a `reply-to-me` snooze; Undo sets `woke_reason = undo` and the row is kept (so History's `snoozed` interaction and the Activity entry stay readable).

### `hide`

| Column | Type | Constraint |
|---|---|---|
| `id` | text | PK, ULID |
| `owner_id` | text | NOT NULL |
| `subject` | text | NOT NULL: `pr:<pr_key>` or `alert:<alert id>` (a system item); at most one active row per `(owner_id, subject)` |
| `until_at` | integer | NOT NULL; created plus one hour (fixed) |
| `created_at` | integer | NOT NULL |
| `cleared_at` | integer | null while hidden; set by expiry, "Unhide" or the PR closing |

An expired hide is not a wake event: at the next evaluation the subject is shown again if it still meets a criterion (AC-F03-1.6).

### `follow_up`

| Column | Type | Constraint |
|---|---|---|
| `id` | text | PK, ULID |
| `owner_id` | text | NOT NULL |
| `pr_key` | text | nullable: a reminder may be about no PR |
| `note` | text | NOT NULL, at most 200 characters, the user's own words; rendered as text; never logged |
| `due_at` | integer | nullable |
| `origin` | text | `remind-me` or `not-me` |
| `created_at` | integer | NOT NULL |
| `done_at` | integer | null until Done |

### `away_state`

| Column | Type | Constraint |
|---|---|---|
| `id` | text | PK, ULID |
| `owner_id` | text | NOT NULL; at most one active row (`ended_at IS NULL`) per owner |
| `started_at` | integer | NOT NULL |
| `until_at` | integer | NOT NULL; after `started_at` and at most 30 days later (a duration is chosen in the Away dialog) |
| `backup_person_id` | text | NOT NULL, a `person` in the directory (question 9); changeable while away |
| `ended_at` | integer | null while away |
| `ended_by` | text | `user` ("I'm back") or `expired` |

The Away list is **derived**: the PRs for which a `review.requested` event for the user (or a team they are in) has `platform_at >= started_at`. It is not a table, so nothing can drift from the cache.

### `away_route`

| Column | Type | Constraint |
|---|---|---|
| `away_id` | text | FK `away_state.id` |
| `pr_key` | text | PK with `away_id` |
| `routed_at` | integer | NOT NULL, the time of the click |
| `action_id` | text | NOT NULL, the id `actions` minted for that click (the post itself is `actions`' row) |

It marks a held request as routed so the list does not offer the click twice. The reviewer change is `actions`' write; this row is only the mark.

## Settings keys (registered by `focus` through the registry)

Read only through the resolver. All Global in v0.1 (a personal choice, not a project policy); the thresholds that are policy (days waiting, branch globs, blocked count, hours before auto-close, priority) are **criterion parameters** in the pack and resolve through the scope cascade (AC-F03-6.8).

| Key | Default | Constraint |
|---|---|---|
| `focus.criticalWarnAt` | 5 | integer from 1 to 50; Critical warns when it holds more items than this |
| `focus.reviewSlotCap` | 5 | integer from 1 to 20; the personal cap on reviews in progress |
| `focus.morningHour` | 9 | integer from 0 to 23; the local hour "tomorrow 9:00" and the checks fallback use, on a business day of the active-hours setting |

## The built-in Focus criteria (data, added to `packs/builtin.json` by T006)

Ten `view` criteria. `then.section` names the reason; `then.order` is the reason's tile (1 to 5); `sort` is `score`. All are enabled and carry no params in v0.1 (a scope may switch one off or, for the six needs, tune it after M4's override of `params`). Every fact below is in the catalogue today except `reviews.byOthers` (question 2).

| Criterion id | Section / order | `when` | Card tag |
|---|---|---|---|
| `view.focus.requested` | `focus.requested` / 1 | `all`: `reviewers.viewerRequested` eq true; `approvals.viewerApprovalStale` eq false; `author.isViewer` eq false | requested |
| `view.focus.raised` | `focus.raised` / 2 | `all`: `ai.raised` eq true; `author.isViewer` eq false | raised |
| `view.focus.owner` | `focus.owner` / 3 | `all`: `ownership.viewerOwns` eq true; `author.isViewer` eq false | `codeowner` |
| `view.focus.mentioned` | `focus.mentioned` / 4 | `mentions.unansweredOfViewer` gt 0 | mention |
| `view.focus.yours-replies` | `focus.yours` / 5 | `all`: `author.isViewer` eq true; `threads.waitingOnViewer` gt 0 | Replies waiting |
| `view.focus.yours-checks` | `focus.yours` / 5 | `all`: `author.isViewer` eq true; `checks.required` eq `failing` | Checks failing |
| `view.focus.yours-conflict` | `focus.yours` / 5 | `all`: `author.isViewer` eq true; `readiness.conflict` eq true | Conflict |
| `view.focus.yours-changes` | `focus.yours` / 5 | `all`: `author.isViewer` eq true; `approvals.changesRequested` eq true | Changes requested |
| `view.focus.yours-ready` | `focus.yours` / 5 | `all`: `author.isViewer` eq true; `readiness.ready` eq true | Ready to merge |
| `view.focus.yours-sla` | `focus.yours` / 5 | `all`: `author.isViewer` eq true; `wait.vsSla` gt 1; `reviews.byOthers` eq 0 | Past SLA, no review |

A reason matches a PR when any enabled criterion in its section matches at the PR's repo scope; the matched criteria's labels are the pills of "Your PR needs you" and each matched criterion has a `Trace` for the popover. `wait.vsSla` for the viewer's own PR must be the time since it was opened or last re-requested, against the SLA; if the metrics provider defines it only for the viewer as reviewer, F14 or F17 adds `wait.sinceRequest` and the criterion reads that (a dependency, [plan](plan.md#dependencies-on-other-sections)).

The urgency criteria are the nine in the pack already (`urgency.incident`, `urgency.release-branch`, `urgency.high-severity-on-high-risk`, `urgency.blocks-other-prs`, `urgency.waiting-on-you`, `urgency.re-requested-or-nudged`, `urgency.last-required-approval`, `urgency.approved-but-blocked`, `urgency.unowned-agent-pr-closing`); the tenth, an expiring credential, is a `SystemAlertSource` (F12).

## Facts Focus needs, and who fills them

| Fact | In the catalogue | Provider (owner) | Until it ships |
|---|---|---|---|
| `reviewers.viewerRequested`, `approvals.*`, `readiness.*`, `checks.required`, `threads.*` | yes | facts, conversations (F04, F05, F07) | the dev fixture provider in `focus` |
| `ownership.viewerOwns`, `ownership.ownedFiles` | yes | **`facts`, built by T021 and T022** (the matcher and its provider) | the dev fixture provider |
| `mentions.unansweredOfViewer` | yes | conversations (F07) | the dev fixture provider |
| `ai.raised`, `ai.highestSeverity`, `ai.openFindings` | yes | agent-runner (F09, F10) | the dev fixture provider; quarantined from risk, fast path and bulk by F17's floors |
| `wait.onViewer`, `wait.vsSla`, `wait.vsTeamP75` | yes | metrics (F14) | the dev fixture provider |
| `reviews.byOthers` | **no** | facts or conversations | F17 adds it (question 2) |

## Focus entry (derived, the API's shape)

Typed in `packages/shared/src/api.ts` (T005), validated at the edge; nothing here is stored.

- **Unknown facts** (amended 2026-12-17, F02 plan D5a): a value Focus shows is the real value or the literal `"unknown"`, the queue's own convention (`OrUnknown` in `api.ts`). Risk, conflict, new commits, replies waiting and approvals needed are that; the AI state is one of six values and never "clean". A card has no field that defaults an unknown to 0 or false, and the schema requires every one of them to be present. The words for why a fact is unknown ("not assessed yet", "mergeability is not cached") are the Why popover's `unknown[]` and the tile's `leftOut[].because`, not part of each card.
- `FocusCard`: `prKey`, `source`, `org`, `repo`, `number`, `title`, `url`, `author` (human, or agent with the directing human), `score`, `waitHours`, `reasons[]`, `urgency[]`, `ai` (exactly one of findings with counts and raised, none, not-run, queued, reviewing, skipped with its reason), `hiddenUntil?`.
- `reasons[]`: `{ reason: 'requested' | 'raised' | 'owner' | 'mentioned' | 'yours', criterionId, tag, detail }`. `detail` is the card's block for that reason: `requested` (who requested, requested at, via team or group), `raised` (the top finding by severity: file, line, model, age, severity, `more` count), `owner` (rule, pattern, via, `ownedFiles`), `mentioned` (`excerpt` of at most 280 characters of the comment as text, author, age, `location`, the thread id), `yours` (`needs[]` of `{ criterionId, label }` and up to two waiting comments, each an excerpt of at most 280 characters, plus `canMerge`, `autoMergeOn` and the platform's word).
- `CriticalItem`: a `FocusCard` with `urgency` of at least one `{ criterionId, label, level: 'now' | 'today' | 'soon', value }`, or a system item `{ alertId, label, level, link }`.
- `FocusResponse`: `leftOut: { reason, count, because }[]` (PRs a reason could not match because a fact is unknown), `hiddenDrafts: number` (the queue's count, shown, never listed), `critical: CriticalItem[]`, `other: FocusCard[]` (PRs by others by score, then the user's own), `tiles: { reason, count }[]` (Other only), `count` (critical plus other), `warn` (critical above `focus.criticalWarnAt`), `ff` (the active reason filter, if any), `slots: { used, cap }`, `away?: { until, backup, held: FocusCard[] }`, `followUps[]`, `asOf`.
- `GET /api/v1/focus?ff=<reason>`; `GET /api/v1/focus/count` (`{ count }`); `GET /api/v1/focus/why?prKey=` (the popover: every reason with its `Trace`, every urgency criterion met with its `Trace`, the top three ranking signals, and the scope each setting came from); `POST /api/v1/focus/snooze` and `/snooze/undo` (Undo); `POST /api/v1/focus/hide` and `/hide/undo`; `POST /api/v1/focus/follow-ups` and `/follow-ups/done`; `POST /api/v1/focus/away`, `/away/backup` and `/away/end` (the route table has GET and POST only, so Undo and Done are POSTs). Each answers with the list as it now stands. None of them calls a platform. A hand-off, a decline, a reply, a merge, a re-run, a nudge and a Route are `actions` routes, not Focus's.
- The live key is `LIVE_KEY_FOCUS` (`focus`), published on any change that can change the list or the count.

## Events

- **Consumed** (a Focus consumer with its own cursor, in `seq` order): `pr.pushed`, `check.changed`, `comment.added`, `mention.received`, `review.requested`, `reviewer.removed`, `vote.changed`, `thread.resolved`, `pr.merged`, `pr.closed`, `pr.raised`, `run.completed`, `policy.changed`, `sync.cycle.completed`, `directory.changed`, `criteria.changed`, `settings.changed`, `credential.status.changed`, `clock.tick`.
- **Produced**: `snooze.woke` (payload: `pr_key`, `until_kind`, `wake_reason`), appended by the consumer when a snooze row wakes. Hiding and away produce none.
- **Activity** (additive `focus` kind in `packages/contracts/src/activity.ts`, T002): `{ kind: 'focus', event: 'snoozed' | 'unsnoozed' | 'hidden' | 'unhidden' | 'away-started' | 'away-ended' | 'routed' | 'follow-up', prKey?, detail }`, where `detail` names the choice (`until-push`, `4h`) and never PR text. A snooze is also written to History's `pr_interaction` as `snoozed` through the activity section's interaction recorder.

## Retention and privacy

Rows end when their PR closes or their time passes and are pruned with the user's History retention (`history.retentionDays`). A `follow_up.note` is the user's own text, local, never logged, never sent to an engine or a platform. The mention excerpt and finding text on a card come from the cache or the findings store at read time and are not copied into any Focus table. Deleting a source (F01) removes that source's PR keys from all four tables.
