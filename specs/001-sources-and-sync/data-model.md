# Data model: F01 Sources and sync

The tables F01 adds to schema v1 of [F00's data model](../000-architecture-foundation/data-model.md#entities-by-section), as a design, not migrations. Each section adds its tables in a numbered migration owned by it, taking the next free number on `main` when it is written ([ADR-0010](../../docs/adr/0010-storage-ports-ids-and-migrations.md)). Rules from F00 apply: natural key plus the platform's stable id (never a display name), UTC integer milliseconds in `*_at`, portable SQL, no JSON1 queries outside `storage`, opaque JSON as text with a TypeBox schema, **no secret in any column**, and `owner_id` only on rows the user creates (the cache has none).

## Ownership

| Table | Owner (only writer) | Migration | Notes |
|---|---|---|---|
| `change_event`, `consumer_cursor` | storage | event log (T005) | `EventLog` port of `change-events.ts`; the log is storage's, the producers are sections |
| `source`, `scope_node` | sync | sync schema (T006) | the user's connected sources: **owner_id** on `source` |
| `pull_request`, `revision`, `changed_file`, `thread`, `comment`, `reviewer_request`, `vote`, `check`, `policy_requirement`, `work_item_link` | sync | T006 | the platform cache |
| `pr_involvement` | sync | T006 | why a PR is in the user's world |
| `sync_cursor`, `rate_budget`, `sync_cycle` | sync | T006 | per source (and per scope for cursors) |
| `source_identity`, `source_group` | sync | T006 | what each credential says about itself; directory reads it |
| `platform_account`, `person`, `team`, `membership` | directory | directory schema (T026) | **owner_id** on `person`, `team` and links |

Settings are not tables here: the `sync.*` keys live in `setting_override` ([plan D10](plan.md#d10-settings-keys-registered-by-sync-through-the-registry)).

## Keys

- **Source** (`source.id`): `gh:github.com`, `gh:ghe.contoso.com`, `ado:dev.azure.com/contoso`, `ado:tfs.contoso.com/DefaultCollection` (Server, after v0.1). The natural key carries the platform host, so one GitHub host with several organisations is one source with many `scope_node` children.
- **Scope node** (`scope_node.natural_key`): the settings scope key. Org: `gh:github.com/acme`; project: `ado:dev.azure.com/contoso/Payments`; repo: `gh:github.com/acme/api`, `ado:dev.azure.com/contoso/Payments/ledger`. `platform_id` holds the stable id (GitHub node id, ADO GUID) so a rename or a transfer updates the label, not the identity. These are the same strings `createKeyScopeTree` parses today; sync's tree replaces it.
- **PR** (`pull_request.id` = `pr_key`): `gh:github.com/acme/api#123`, `ado:dev.azure.com/contoso/Payments/ledger!456`, with `platform_id` alongside. A transfer or rename keeps the row, rewrites `pr_key` through a `pr.moved` event and keeps the old key in `pr_alias` (a column of old keys, so a link or a viewed mark made under the old key still resolves).

## Platform cache (owner: sync)

| Table | Key | Main fields | Source on each platform |
|---|---|---|---|
| `source` | id | owner_id, platform (`github`, `ado`), base_url, edition (`github.com`, `ghec`, `ghes`, `ado-services`, `ado-server`), display_name, added_at, last_discovered_at, access (`ok`, `no-access`, `sso-required`, `unreachable`) | what the user typed, normalised |
| `scope_node` | natural_key | source_id, level (`org`, `project`, `repo`), parent, platform_id, name, default_branch, archived, seen_at, access | GitHub orgs and repos; ADO projects and repos |
| `pull_request` | pr_key | platform_id, repo, number, author_account, state (`open`, `merged`, `closed`), draft, title, body, base_ref, head_ref, head_sha, created_at, updated_at, closed_at, merged_at, mergeable, labels (opaque), fetched_at, stale_since | GitHub PR; ADO PR |
| `revision` | (pr_key, revision_id) | kind (`head-sha`, `iteration`), sha, pushed_at, force_push, parent_sha | GitHub: commits and force-push timeline items; ADO: iterations |
| `changed_file` | (pr_key, revision_id, path) | status, additions, deletions, old_path, kind (generated, lockfile, test, doc; from path rules, F05) | files / iteration changes. Content hashes are F06's: it reads blobs through `getFileContent` |
| `thread` | platform_id | pr_key, path, line, side, revision_id, resolved, resolved_by, outdated, kind (`review`, `issue`) | GitHub review threads and issue comments; ADO threads with `threadContext` |
| `comment` | platform_id | thread_id, author_account, body, created_at, edited_at, in_reply_to | same |
| `reviewer_request` | (pr_key, reviewer_ref) | reviewer_kind (`account`, `team`, `group`), required, requested_at, requested_by | GitHub requested reviewers; ADO reviewers and required groups |
| `vote` | (pr_key, reviewer_ref, revision_id) | value (neutral: `approved`, `changes-requested`, `commented`, `waiting`, `rejected`, `none`), platform_value, voted_at, stale | GitHub reviews; ADO votes 10, 5, 0, -5, -10 |
| `check` | (pr_key, revision_id, name) | state (`pending`, `success`, `failure`, `neutral`, `skipped`), required, url, started_at, completed_at | GitHub check runs and statuses; ADO policy evaluation status for build policies |
| `policy_requirement` | (pr_key, name) | kind (`required-reviewers`, `build`, `comments-resolved`, `work-item`, `min-reviewers`), state, required_paths (opaque), blocking | GitHub branch protection and rulesets; ADO branch policies |
| `work_item_link` | (pr_key, ref) | title, state, type, priority, tags | GitHub linked issues (closing references); ADO work items |
| `pr_involvement` | (pr_key, account_id, reason) | reason: `review-requested`, `team-review-requested`, `author`, `mentioned`, `code-owner`, `involved`; first_seen_at, last_seen_at | the searches on the Platform notes table; mentions are parsed from threads on ADO |

An excluded scope's rows are kept, flagged by the read-side filter (the resolved `sync.excluded` at read time), never fetched again until re-included. Closed and merged PRs stay for `sync.eventRetentionDays`, then a housekeeping job prunes them with their children.

## Sync state (owner: sync)

| Table | Key | Fields |
|---|---|---|
| `sync_cursor` | (source_id, scope_key, kind) | cursor_at (platform time), cursor_token (opaque page token), last_full_at, overlap_ms |
| `rate_budget` | source_id | limit, remaining, used, reset_at, resume_at (null if open), observed_at, kind (`primary`, `secondary`, `retry-after`) |
| `sync_cycle` | id | source_id, started_at, finished_at, state (`running`, `ok`, `partial`, `failed`, `skipped`), partial_reason, resume_at, prs_changed, events, api_calls, rate_remaining, trigger (`scheduled`, `manual`, `catch-up`), correlation_id. The chip reads the latest row per source and the latest `ok` finish time. |
| `source_identity` | source_id | login, platform_user_id, email, email_verified, display_name, kind (`person`, `service`, `bot`), groups_readable, scopes_seen (opaque), observed_at |
| `source_group` | (source_id, group_ref) | name, kind (`team`, `group`), parent, members (opaque list of logins; null when the credential cannot read them), observed_at |

## Event log (owner: storage)

`change_event` and `consumer_cursor` are as ADR-0011 and `packages/contracts/src/change-events.ts` define them: `seq` (local ingest order), `id`, `source_id`, `event_key` with `UNIQUE (source_id, event_key)` and `ON CONFLICT DO NOTHING`, `kind`, `pr_key`, `platform_at`, `ingested_at`, `backfill`, `payload` (ids and flags only, never text from a PR). Retention is `sync.eventRetentionDays` (default 90).

### Event keys

Keys come from platform facts, never poll time or a counter. The nine kinds in AC-F01-2.4 and the rest F01 produces:

| Kind | Key | Platform fact |
|---|---|---|
| `pr.discovered` (first sync only, `backfill`) | `disc:<pr_key>` | first sight |
| `pr.opened` | `open:<platform_id>` | PR created |
| `pr.pushed` | `push:<pr_key>:<sha>`; ADO `pr:<id>:iteration:<n>` | new head or iteration |
| `pr.updated` (title, body, base, draft) | `upd:<pr_key>:<field>:<updated_at>` | field change |
| `pr.reopened` | `reopen:<platform_id>:<reopened_at>` | timeline |
| `pr.merged` | `merge:<platform_id>` | merged |
| `pr.closed` | `close:<platform_id>:<closed_at>` | closed unmerged |
| `pr.moved` | `moved:<platform_id>:<new_pr_key>` | transfer, rename |
| `comment.added` | `comment:<comment_platform_id>` | comment id |
| `mention.received` | `mention:<comment_platform_id>:<account_id>` | an `@` of the user (or a linked account) in a comment or description |
| `thread.resolved` | `resolved:<thread_id>:<resolved_at>` | resolve action |
| `review.requested` | `reqrev:<pr_key>:<reviewer_ref>:<requested_at>` | request event |
| `reviewer.removed` | `unreq:<pr_key>:<reviewer_ref>:<removed_at>` | removal |
| `vote.changed` | `vote:<pr_key>:<reviewer_ref>:<value>:<platform_ts>` | review or vote |
| `check.changed` | `check:<pr_key>:<sha>:<name>:<state>` | check state on a head |
| `policy.changed` | `policy:<pr_key>:<name>:<state>:<sha>` | policy evaluation |
| `sync.cycle.completed`, `sync.cycle.partial` | `cycle:<sync_cycle.id>` | internal |

`mention.received` needs "me": the set of the user's account ids per source from `source_identity` (and, once linked, their other accounts). The first version matches the credential's own login on each source; cross-platform linked accounts widen it when `directory` lands (T027).

## Directory (owner: directory)

| Table | Key | Fields |
|---|---|---|
| `platform_account` | (source_id, platform_user_id) | **owner_id**, login, display_name, email, email_verified, kind, is_me_for (principal id or null), first_seen_at, last_seen_at |
| `person` | id | **owner_id**, display_name; one row per human, however many accounts |
| `person_account` | (person_id, source_id, platform_user_id); an account is in one person | link_kind (`email`, `user`), confirmed_at, **owner_id**; unlink deletes the row |
| `link_refusal` | (owner_id, the two accounts, in one fixed order) | refused_at: a pair the user unlinked, so the same email match is not made again silently; linking the pair again forgets it |
| `team` | id; unique (owner_id, source_id, group_ref) | **owner_id**, name, kind (`team`, `group`), parent; seeded from `source_group`; app teams across platforms are F02 US6 (#155) and extend this |
| `membership` | (team_id, source_id, platform_user_id) | by account, not by person: an account that is not linked has no person yet; the person is found through `person_account` |

No `repo_access` table: the "no access" states come from `scope_node.access` in sync, and nothing else read what a credential sees per repo. Migration 11 dropped the table that migration 10 made (#445). A consumer that needs it (F02 ownership, F14 load) brings it back with its own migration.

## Relationships

```mermaid
erDiagram
    SOURCE ||--o{ SCOPE_NODE : "has orgs, projects, repos"
    SCOPE_NODE ||--o{ SCOPE_NODE : "parent of"
    SCOPE_NODE ||--o{ PULL_REQUEST : "repo has"
    PULL_REQUEST ||--o{ REVISION : "has"
    PULL_REQUEST ||--o{ THREAD : "has"
    THREAD ||--o{ COMMENT : "has"
    PULL_REQUEST ||--o{ REVIEWER_REQUEST : "asks"
    PULL_REQUEST ||--o{ VOTE : "receives"
    PULL_REQUEST ||--o{ CHECK : "runs"
    PULL_REQUEST ||--o{ POLICY_REQUIREMENT : "requires"
    PULL_REQUEST ||--o{ WORK_ITEM_LINK : "links"
    PULL_REQUEST ||--o{ PR_INVOLVEMENT : "involves"
    SOURCE ||--o{ SYNC_CURSOR : "per scope"
    SOURCE ||--|| RATE_BUDGET : "has"
    SOURCE ||--o{ SYNC_CYCLE : "runs"
    SOURCE ||--o| SOURCE_IDENTITY : "credential is"
    SOURCE ||--o{ CHANGE_EVENT : "emits"
    SOURCE_IDENTITY ||--o{ PLATFORM_ACCOUNT : "feeds"
    PLATFORM_ACCOUNT }o--o| PERSON : "linked to"
```

## Open points

- `pr_alias` and the exact `vote` neutral values are fixed in T001 with the typed model, then mirrored here.
- Retention of closed PRs follows the event retention (90 days) unless the owner wants a separate setting.
- Content hashes for viewed marks and "since my last review" are F06's; if F06 needs `changed_file.content_hash` at sync time rather than at view time, it is an additive column in F06's migration.
