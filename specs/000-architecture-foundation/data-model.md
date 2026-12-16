# Data model: F00 Architecture foundation

Schema v1 as a design, not migrations. Feature plans add columns and tables through numbered migrations owned by their section ([ADR-0010](../../docs/adr/0010-storage-ports-ids-and-migrations.md)).

## Rules

- **State is stored normalized and derived on change.** The platform is the truth for PR data; the app caches it. The event log triggers recomputation and feeds metrics; it is not the source of current state.
- **Ids.** App rows use a ULID `id` (text, 26 chars). Platform entities use a **natural key** plus the platform's stable id, never a display name:
  - source: `gh:github.com`, `ado:dev.azure.com/contoso`
  - repo: `gh:github.com/<nodeId>` (GitHub node id), `ado:dev.azure.com/contoso/<repoGuid>`
  - PR (`pr_key`): `gh:github.com/acme/api#123`, `ado:dev.azure.com/acme/Proj/api!456`, with the platform id kept alongside so renames and transfers keep history.
- **Ownership.** Every table has one owning section, the only one that writes it (enforced by repository ports). Others read through that section's `index.ts`.
- **Principal.** Every request and job carries a `Principal` (`{ id, kind: 'local' }` in phase 1; a ULID made at first start). **User-owned rows carry `owner_id`** = principal id: everything the user creates or configures (PO decision, 2026-12-16, G17). Platform cache rows do not, and `clone` and `worktree` are machine-owned, so they carry none. Child rows (`finding`, `credential_status`, `criterion_version` and similar) take their owner from their parent. There is no `tenant_id`.
- **Time.** UTC, integer milliseconds since epoch, column suffix `_at`. Days for caps use the user's local day as text (`local_day`, `2026-12-16`).
- **Money.** Integer micro-USD (`*_micros`).
- **Untrusted text.** PR titles, bodies and comment bodies are stored but never logged, never sent to criteria except as literal `containsAny`, and always fenced in prompts.
- **Secrets.** No column ever holds one. `credential_ref` holds a reference.
- **Portable SQL.** `INSERT … ON CONFLICT … DO UPDATE`; no `rowid` semantics in domain code; no JSON1 queries outside `storage`; JSON columns are opaque text with a TypeBox schema.

## Entities by section

| Section | Entity (table) | Key | Main fields |
|---|---|---|---|
| storage | `meta` | `key` | schema_version, app_version, created_at, principal_id |
| storage | `migration_history` | `version` | applied_at, app_version, backup_path |
| credentials | `credential_ref` | id | scope_ref, kind (`file`, `keychain`, `env`, `cli-login`, `ssh-key`, `ssh-agent`), locator (path or item name, never the value), purpose (`api`, `git`, `engine`), **owner_id** |
| credentials | `credential_status` | credential_ref_id | identity_login, scopes, expires_at, perms_warning, last_test_at, last_result |
| settings | `setting_override` | id; unique (owner_id, scope_ref, key, item_id) | **owner_id**, scope_ref (natural key), layer (`global`, `source`, `org`, `repo`), key, item_id (`''` unless a merge-by-id collection), value (JSON), updated_at, updated_by (principal); SQL in `server/src/sections/settings/domain/store.ts` |
| settings | key registry | (code) | `SettingDefinition`: key, schema, default, minScope (the deepest scope that may override it), globalOnly, combine (`nearest`, `min`, `merge-by-id`), tab, since. The time model's keys: `time.activeHours` {timeZone, days, start, end} (default America/New_York, Mon-Fri 06:00-20:00), `time.timeZone` and `time.locale` (default detected from the OS on first run, then stored at Global), `time.businessHours` {days, start, end} (default Mon-Fri 09:00-17:00, in `time.timeZone` of the same scope), `time.holidays` (merge-by-id, item id `YYYY-MM-DD`, default none) |
| criteria | criteria definitions | stored as the `criteria` collection setting, item id = criterion id | schemaVersion, kind, version, when, then, params, enabled; history rows below |
| criteria | `criterion_version` | id; unique (criterion_id, scope_ref, version) | definition (JSON), saved_at, saved_by |
| criteria | `criteria_result` | (pr_key, principal_id, criterion_id) | criterion_version, scope_ref, result (`true`/`false`/`unknown`), evaluated_at |
| activity | `activity_entry` | id | see below |
| sync | `source`, `scope_node` | natural key | platform, base_url, parent, platform_id, display name, excluded |
| sync | `pull_request` | pr_key | repo, author account, state, base/head refs, title, body, labels, draft, platform timestamps |
| sync | `revision` | (pr_key, head_sha or iteration) | pushed_at, force_push |
| sync | `changed_file` | (pr_key, revision, path) | status, content_hash, additions, deletions |
| sync | `thread`, `comment` | platform id | location (path, line, revision), author account, body, resolved |
| sync | `reviewer_request`, `vote` | (pr_key, account or team) | required, vote, revision voted on |
| sync | `check`, `policy_requirement` | (pr_key, name, revision) | required, state |
| sync | `work_item_link` | (pr_key, ref) | priority, tags |
| sync | `sync_cursor`, `rate_budget` | (source, scope) | cursor, last_cycle_at / remaining, reset_at |
| directory | `platform_account` | (source, platform_user_id) | login, display, `is_me_for` (principal id or null), kind (`person`, `service`, `bot`) |
| directory | `person`, `team`, `membership` | id | person ↔ accounts; app teams mapped to platform teams/groups and repos |
| directory | `repo_access` | (account_id, repo) | seen_at (which credential sees which repo) |
| facts | `pr_facts` | (pr_key, revision) | provenance, risk tier + rule, ownership matches, readiness, content-check flags, file-kind bitsets (derived, cached) |
| conversations | (derived) | | whose-turn per thread, recomputed |
| metrics | `metric_sample`, `baseline` | id | team, window, value, n, coverage |
| agent-runner | `review_run` | id | **owner_id**, job_id, pr_key, head_sha, engine_id, model requested/used, preset hash, prompt hash, trigger (rule ids, manual, bulk), billing_src, cost_basis, state, ai_state, stale, canary_ok_at, run_dir |
| agent-runner | `finding`, `finding_feedback` | id | severity, path:line, title, body; feedback Useful/Wrong/Noise, **owner_id** |
| agent-runner | `cost_ledger` | id | **owner_id**, see below |
| agent-runner | `prompt_preset` | id | **owner_id**, name, template, version |
| review | `viewed_mark` | (owner_id, pr_key, path) | content_hash viewed, viewed_at |
| review | `review_mark` | (owner_id, pr_key) | last reviewed head_sha |
| review | `draft` | id | **owner_id**, target, text, caret |
| ranking | (derived) | | score + contributions, FTS index |
| focus | `snooze`, `hide`, `follow_up`, `away_state` | id | **owner_id**, subject, until / conditions |
| actions | `action`, `action_batch`, `action_result` | id (= action id) | see below |
| notifications | `notification_log`, `nudge_log` | id; unique (kind, subject, local_day) | **owner_id**, channel, sent_at |
| service | launch token | not stored in the DB: memory + `<dataDir>/run/token` (0600) | |
| workspace | `clone`, `worktree` | id | remote match, path, pr_key, last_used_at, size_bytes |

## Entity diagram

Schema v1 in three views, so each stays readable. Entity names are the table names in capitals; attributes are keys and the columns that carry a relationship, not the full column list (see the table above and the SQL below). `owner_id` is the `Principal` of ADR-0010. Tables marked *proposed* are named in a gap below and are not part of schema v1 yet.

**1. Platform data, identity and workspace** (`sync`, `directory`, `facts`, `workspace`, `metrics`)

```mermaid
erDiagram
    SOURCE ||--o{ SCOPE_NODE : "has orgs, projects, repos"
    SCOPE_NODE ||--o{ SCOPE_NODE : "parent of"
    SOURCE ||--o{ SYNC_CURSOR : "per scope"
    SOURCE ||--o{ RATE_BUDGET : "per scope"
    SOURCE ||--o{ PLATFORM_ACCOUNT : "knows"
    PERSON ||--o{ PLATFORM_ACCOUNT : "is"
    PERSON ||--o{ MEMBERSHIP : "belongs"
    TEAM ||--o{ MEMBERSHIP : "has"
    TEAM ||--o{ TEAM_REPO : "owns (proposed)"
    SCOPE_NODE ||--o{ TEAM_REPO : "owned by"
    PLATFORM_ACCOUNT ||--o{ REPO_ACCESS : "sees"
    SCOPE_NODE ||--o{ REPO_ACCESS : "visible to"
    SCOPE_NODE ||--o{ PULL_REQUEST : "repo holds"
    PLATFORM_ACCOUNT ||--o{ PULL_REQUEST : "authors"
    PULL_REQUEST ||--o{ REVISION : "pushes"
    REVISION ||--o{ CHANGED_FILE : "touches"
    REVISION ||--o| PR_FACTS : "derived"
    PULL_REQUEST ||--o{ THREAD : "has"
    THREAD ||--o{ COMMENT : "has"
    PLATFORM_ACCOUNT ||--o{ COMMENT : "writes"
    PULL_REQUEST ||--o{ REVIEWER_REQUEST : "asks"
    PLATFORM_ACCOUNT ||--o{ REVIEWER_REQUEST : "asked"
    PULL_REQUEST ||--o{ VOTE : "receives"
    PULL_REQUEST ||--o{ CHECK_RESULT : "runs"
    PULL_REQUEST ||--o{ POLICY_REQUIREMENT : "requires"
    PULL_REQUEST ||--o{ WORK_ITEM_LINK : "links"
    SCOPE_NODE ||--o{ CLONE : "cloned as"
    CLONE ||--o{ WORKTREE : "has"
    PULL_REQUEST ||--o{ WORKTREE : "reviewed in"
    TEAM ||--o{ METRIC_SAMPLE : "measured"

    SOURCE {
        text id PK "gh:github.com"
    }
    SCOPE_NODE {
        text id PK
        text source_id FK
        text parent_id FK
        text kind "org, project, repo"
    }
    SYNC_CURSOR {
        text source_id PK
        text scope_id PK
    }
    RATE_BUDGET {
        text source_id PK
        text scope_id PK
    }
    PLATFORM_ACCOUNT {
        text source_id PK
        text platform_user_id PK
        text is_me_for "principal id or null"
    }
    PERSON {
        text id PK
    }
    TEAM {
        text id PK
    }
    MEMBERSHIP {
        text person_id PK
        text team_id PK
    }
    TEAM_REPO {
        text team_id PK
        text scope_id PK
    }
    REPO_ACCESS {
        text account_id PK
        text repo_id PK
    }
    PULL_REQUEST {
        text pr_key PK
        text repo_id FK
        text author_account FK
    }
    REVISION {
        text pr_key PK
        text revision PK "head sha or iteration"
    }
    CHANGED_FILE {
        text pr_key PK
        text revision PK
        text path PK
        text content_hash
    }
    PR_FACTS {
        text pr_key PK
        text revision PK
    }
    THREAD {
        text id PK
        text pr_key FK
    }
    COMMENT {
        text id PK
        text thread_id FK
        text author_account FK
    }
    REVIEWER_REQUEST {
        text pr_key PK
        text account_or_team PK
    }
    VOTE {
        text pr_key PK
        text account PK
        text revision "voted on"
    }
    CHECK_RESULT {
        text pr_key PK
        text name PK
        text revision PK
    }
    POLICY_REQUIREMENT {
        text pr_key PK
        text name PK
        text revision PK
    }
    WORK_ITEM_LINK {
        text pr_key PK
        text ref PK
    }
    CLONE {
        text id PK
        text repo_id FK
        text path
    }
    WORKTREE {
        text id PK
        text clone_id FK
        text pr_key FK
    }
    METRIC_SAMPLE {
        text id PK
        text team_id FK
    }
```

**2. Review, agent runs, actions and what is private to the user** (`agent-runner`, `review`, `focus`, `actions`, `notifications`)

```mermaid
erDiagram
    PRINCIPAL ||--o{ VIEWED_MARK : "owns"
    PRINCIPAL ||--o{ REVIEW_MARK : "owns"
    PRINCIPAL ||--o{ DRAFT : "owns"
    PRINCIPAL ||--o{ SNOOZE : "owns"
    PRINCIPAL ||--o{ HIDE : "owns"
    PRINCIPAL ||--o{ FOLLOW_UP : "owns"
    PRINCIPAL ||--o{ AWAY_STATE : "owns"
    PRINCIPAL ||--o{ ACTION : "clicks"
    PRINCIPAL ||--o{ FINDING_FEEDBACK : "gives"
    PULL_REQUEST ||--o{ VIEWED_MARK : "per file"
    PULL_REQUEST ||--o{ REVIEW_MARK : "last reviewed"
    PULL_REQUEST ||--o{ DRAFT : "targets"
    PULL_REQUEST ||--o{ SNOOZE : "snoozed"
    PULL_REQUEST ||--o{ HIDE : "hidden"
    PULL_REQUEST ||--o{ FOLLOW_UP : "followed"
    PULL_REQUEST ||--o{ REVIEW_RUN : "reviewed by"
    JOB ||--o| REVIEW_RUN : "runs"
    PROMPT_PRESET ||--o{ REVIEW_RUN : "used by"
    REVIEW_RUN ||--o{ FINDING : "produces"
    FINDING ||--o{ FINDING_FEEDBACK : "rated"
    REVIEW_RUN ||--o{ COST_LEDGER : "charges"
    ACTION_BATCH ||--o{ ACTION : "groups"
    PULL_REQUEST ||--o{ ACTION : "targets"
    ACTION ||--o| ACTION_RESULT : "ends in"
    FINDING }o--o| ACTION : "posted by (proposed link)"
    PULL_REQUEST ||--o{ NOTIFICATION_LOG : "about"
    PULL_REQUEST ||--o{ NUDGE_LOG : "nudged"
    ENGINE_CANARY }o--o{ REVIEW_RUN : "gates (proposed)"

    PRINCIPAL {
        text id PK "meta.principal_id"
    }
    PULL_REQUEST {
        text pr_key PK
    }
    VIEWED_MARK {
        text owner_id PK
        text pr_key PK
        text path PK
        text content_hash
    }
    REVIEW_MARK {
        text owner_id PK
        text pr_key PK
        text head_sha
    }
    DRAFT {
        text id PK
        text owner_id FK
        text target
    }
    SNOOZE {
        text id PK
        text owner_id FK
        text subject
    }
    HIDE {
        text id PK
        text owner_id FK
        text subject
    }
    FOLLOW_UP {
        text id PK
        text owner_id FK
        text subject
    }
    AWAY_STATE {
        text id PK
        text owner_id FK
    }
    JOB {
        text id PK
        text dedupe_key
        text state
    }
    PROMPT_PRESET {
        text id PK
        text owner_id FK
    }
    REVIEW_RUN {
        text id PK
        text job_id FK
        text pr_key FK
        text head_sha
        text engine_id
        text owner_id FK
    }
    FINDING {
        text id PK
        text run_id FK
    }
    FINDING_FEEDBACK {
        text id PK
        text finding_id FK
        text owner_id FK
    }
    COST_LEDGER {
        text id PK
        text run_id FK
        text kind "reserve, settle, release, adjust"
        text owner_id FK
    }
    ENGINE_CANARY {
        text engine_id PK
        text engine_version PK
    }
    ACTION_BATCH {
        text id PK
    }
    ACTION {
        text id PK "the click"
        text owner_id FK
        text batch_id FK
        text pr_key FK
    }
    ACTION_RESULT {
        text action_id PK
    }
    NOTIFICATION_LOG {
        text id PK
        text kind
        text subject
        text local_day
        text owner_id FK
    }
    NUDGE_LOG {
        text id PK
        text kind
        text subject
        text local_day
        text owner_id FK
    }
```

**3. Storage, settings, credentials, criteria and Activity** (`storage`, `settings`, `credentials`, `criteria`, `activity`)

```mermaid
erDiagram
    META ||--o{ MIGRATION_HISTORY : "records"
    SOURCE ||--o{ CHANGE_EVENT : "emits"
    PULL_REQUEST ||--o{ CHANGE_EVENT : "about"
    CHANGE_EVENT ||--o{ CONSUMER_CURSOR : "read up to"
    JOB ||--o{ WORKER_HEARTBEAT : "leased by"
    SCOPE_NODE ||--o{ SETTING_OVERRIDE : "overrides at"
    SCOPE_NODE ||--o{ CREDENTIAL_REF : "credential at"
    CREDENTIAL_REF ||--o| CREDENTIAL_STATUS : "tested as"
    SETTING_OVERRIDE ||--o{ CRITERION_VERSION : "criteria items (collection)"
    CRITERION_VERSION ||--o{ CRITERIA_RESULT : "evaluated"
    PULL_REQUEST ||--o{ CRITERIA_RESULT : "matches"
    PRINCIPAL ||--o{ ACTIVITY_ENTRY : "did"
    ACTION ||--o| ACTIVITY_ENTRY : "recorded as"
    REVIEW_RUN ||--o| ACTIVITY_ENTRY : "recorded as"

    META {
        text key PK
        int schema_version
    }
    MIGRATION_HISTORY {
        int version PK
        text backup_path
    }
    SOURCE {
        text id PK
    }
    SCOPE_NODE {
        text id PK
    }
    PULL_REQUEST {
        text pr_key PK
    }
    CHANGE_EVENT {
        int seq PK
        text id UK
        text source_id FK
        text event_key UK
        text pr_key FK
    }
    CONSUMER_CURSOR {
        text consumer PK
        int seq
    }
    JOB {
        text id PK
    }
    WORKER_HEARTBEAT {
        text instance_id PK
    }
    SETTING_OVERRIDE {
        text id PK
        text scope_ref
        text key
        text item_id
        text owner_id FK
    }
    CREDENTIAL_REF {
        text id PK
        text scope_ref
        text kind "locator only, never a value"
        text owner_id FK
    }
    CREDENTIAL_STATUS {
        text credential_ref_id PK
    }
    CRITERION_VERSION {
        text id PK
        text criterion_id
        int version
        text scope_ref
    }
    CRITERIA_RESULT {
        text pr_key PK
        text principal_id PK
        text criterion_id PK
    }
    PRINCIPAL {
        text id PK
    }
    ACTIVITY_ENTRY {
        text id PK
        text owner_id FK
        text action_id FK
        text run_id FK
    }
    ACTION {
        text id PK
    }
    REVIEW_RUN {
        text id PK
        text owner_id FK
    }
```

Reading the diagrams: a section writes only its own entities (the section column in the table above). The relationships that cross sections (for example `FINDING` to `ACTION`, `ACTIVITY_ENTRY` to `ACTION`) are by id, read through the owning section's `index.ts`, never by a join across sections' repositories.

## Core tables

### `change_event` (written by sync and by internal producers; log owned by storage)

```sql
CREATE TABLE change_event (
  seq          INTEGER PRIMARY KEY AUTOINCREMENT, -- local ingest order; never exported as identity
  id           TEXT NOT NULL UNIQUE,              -- ULID
  source_id    TEXT NOT NULL,
  event_key    TEXT NOT NULL,                     -- platform-derived: push:<pr_key>:<sha>, comment:<platformId>, ...
  kind         TEXT NOT NULL,                     -- pr.opened, pr.pushed, run.completed, settings.changed, ...
  pr_key       TEXT,
  platform_at  INTEGER,                           -- platform timestamp; metrics order by this
  ingested_at  INTEGER NOT NULL,
  backfill     INTEGER NOT NULL DEFAULT 0,
  payload      TEXT NOT NULL,                     -- ids and flags only, no PR text
  UNIQUE (source_id, event_key)
);
CREATE TABLE consumer_cursor (consumer TEXT PRIMARY KEY, seq INTEGER NOT NULL, updated_at INTEGER NOT NULL);
```

### `job` (the queue; implementation of the `JobQueue` port, owned by storage)

```sql
CREATE TABLE job (
  id               TEXT PRIMARY KEY,              -- ULID
  kind             TEXT NOT NULL,                 -- sync.source, review.run, digest.send, housekeeping.*, criteria.reeval
  payload_version  INTEGER NOT NULL,
  payload          TEXT NOT NULL,                 -- ids only
  dedupe_key       TEXT,                          -- unique among non-final states
  principal_id     TEXT NOT NULL,
  state            TEXT NOT NULL,                 -- queued, deferred, waiting, leased, running, cancel_requested,
                                                  -- succeeded, failed, cancelled, superseded, skipped
  reason           TEXT,                          -- why deferred, waiting, skipped or failed
  not_before       INTEGER NOT NULL,
  priority         INTEGER NOT NULL,
  attempt          INTEGER NOT NULL DEFAULT 0,
  interruptions    INTEGER NOT NULL DEFAULT 0,   -- times a worker died holding the lease; the second makes the job poison
  max_attempts     INTEGER NOT NULL,
  lease_owner      TEXT, lease_expires_at INTEGER,
  child_pid        INTEGER, child_started_at INTEGER,
  correlation      TEXT NOT NULL,                 -- { eventId, actionId, runId } restored into log context
  created_at       INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX job_dedupe_open ON job(dedupe_key)
  WHERE state NOT IN ('succeeded','failed','cancelled','superseded','skipped');
CREATE INDEX job_ready ON job(state, not_before, priority, created_at);
CREATE TABLE worker_heartbeat (instance_id TEXT PRIMARY KEY, pid INTEGER, started_at INTEGER,
  beat_at INTEGER NOT NULL, app_version TEXT NOT NULL, draining INTEGER NOT NULL DEFAULT 0);
```

Review-run jobs use `dedupe_key = sha256(pr_key, head_sha, engine, model, preset_hash, mode)`. A new head SHA supersedes older open jobs for that PR.

**Job state → AI state** (principle II, one explicit state per PR):

| Job / run state | AI state shown |
|---|---|
| none | not run |
| queued, admitted, leased | queued |
| deferred | skipped for now: reason · runs at hh:mm |
| waiting | queued: waiting for credential / power / network (reason) |
| running | reviewing |
| succeeded, findings > 0 | findings (by severity) |
| succeeded, 0 findings | no findings |
| skipped, failed, cancelled | skipped: reason |
| superseded, or head moved after success | stale (owner decision 13: add "stale" as a state) |

### `cost_ledger` (agent-runner; `CostMeter` is the only writer)

Owned (G17: `owner_id`). Migration 2, tagged `agent-runner`. `pr_key`, `trigger`, `note` and `resets_at` come from the ledger domain (PO decision on #179); `cost_basis` and `engine_id` stay empty until the runner passes them at settlement.

```sql
CREATE TABLE cost_ledger (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, run_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('reserve','settle','release','adjust')),
  micros INTEGER NOT NULL,
  tokens_in INTEGER, tokens_out INTEGER, tokens_cache_r INTEGER, tokens_cache_w INTEGER, wall_ms INTEGER,
  cost_basis TEXT,               -- engine-estimate, computed-list-price, user-rate, none; set when the runner settles
  billing_src TEXT NOT NULL,     -- subscription, api-key, azure, local-compute, ci, unknown
  engine_id TEXT, model TEXT, rule_ids TEXT,
  scope_path TEXT NOT NULL,      -- the run's scope keys joined with ' > ', global first: global > source:gh > project:gh/web > repo:contoso/web-app
  local_day TEXT NOT NULL, created_at INTEGER NOT NULL,
  pr_key TEXT NOT NULL,          -- org/repo#number, for the per-PR cap
  "trigger" TEXT NOT NULL CHECK ("trigger" IN ('unattended','manual')),
  note TEXT CHECK (note IS NULL OR note IN ('lost','plan-limit')),
  resets_at INTEGER              -- plan-limit events: when the plan resets, or null when unknown
);
CREATE INDEX cost_ledger_run ON cost_ledger(run_id);
CREATE INDEX cost_ledger_day_scope ON cost_ledger(local_day, scope_path);
```

Append-only. Spend per rule, scope, engine and day comes from views. A run's net charge is `reserve + settle + release + adjust`; a lost result has no `settle`, so its reservation stays as the charge.

### `activity_entry` (activity; written only through `activity.record`)

```sql
CREATE TABLE activity_entry (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL,
  kind TEXT NOT NULL,           -- sync, agent-run, post, settings, criteria, credentials, notify, system
  at INTEGER NOT NULL,
  subject TEXT,                 -- pr_key, scope ref or source id
  summary TEXT NOT NULL,        -- rendered from data; never PR text beyond the stored title
  why TEXT,                     -- rule ids, criterion id@version, trigger event, or the click
  action_id TEXT,               -- for posts: the click that authorized it
  run_id TEXT, cost_micros INTEGER, duration_ms INTEGER,
  correlation TEXT NOT NULL,    -- reqId, cycleId, eventId, jobId, runId, actionId
  data TEXT NOT NULL            -- kind-specific JSON (schema in contracts/activity.ts)
);
CREATE INDEX activity_by_time ON activity_entry(owner_id, at);
CREATE INDEX activity_by_subject ON activity_entry(subject, at);
```

### `action`, `action_batch`, `action_result` (actions)

```sql
CREATE TABLE action (
  id TEXT PRIMARY KEY,          -- action id minted by the UI for one click, verified server-side
  owner_id TEXT NOT NULL, batch_id TEXT,
  kind TEXT NOT NULL,           -- vote, comment, reply, resolve, merge, auto-merge, reviewers, assign, label, close, rerun-checks, nudge, post-finding
  surface TEXT NOT NULL,        -- e.g. focus-card, review-header, bulk-panel
  key TEXT,                     -- keyboard shortcut if used
  confirmation TEXT,            -- the text shown, for votes, merges and reviewer changes
  pr_key TEXT NOT NULL, head_sha TEXT,
  state TEXT NOT NULL,          -- pending, succeeded, failed, refused
  created_at INTEGER NOT NULL
);
CREATE TABLE action_result (action_id TEXT PRIMARY KEY, platform_ref TEXT, platform_url TEXT,
  error TEXT, completed_at INTEGER NOT NULL);
```

An action id is used once (`UNIQUE`); a replay is refused.

### Criteria tables

Definitions live in the settings cascade as one collection key, `criteria`, merged per item by id. A scope may override `enabled` and `params`; replacing `when` at a lower scope is owner decision 14. Each save writes a `criterion_version` row (who, when, full definition), which serves history, restore (AC-F17-1.3) and the Activity entry (kind `criteria`). `criteria_result` is materialized per evaluation; explanations are not stored and are recomputed on demand.

## State transitions

- **Job**: `queued → (admit) → leased → running → succeeded | failed | cancelled | superseded | skipped`. Holding states: `deferred` (limit, with `not_before`), `waiting` (credential, power, network, pause), `cancel_requested`. A lease that expires returns the job to `queued` once with `attempt+1`; a second interruption fails it.
- **Action**: `pending → succeeded | failed`; `refused` when validation fails (approval policy, bulk cap, eligibility, stale head).
- **Viewed mark**: removed when the file's content hash changes on push (AC-F06-2.3).

## Retention

Defaults (Global settings, F13): change events 90 days (metrics keep their samples), Activity 180 days, run folders 30 days or 500 MB, logs 7 days or 100 MB. Run summaries, findings and feedback are kept as long as metrics need them (F14 conflict C9, deferred to the F13 plan).

**Activity** is pruned once a day by a recurring worker job (`activity.prune`), to the Global setting `activity.retentionDays` (30, 90, 180 or 365; 180 by default): entries older than that go, except `post` entries, which are kept for a year or for the setting if it is longer (AC-F13-4.4). **Cost breaker state** (`agent-runner.breaker`: when it tripped, why, and the failure streak) is one JSON value in `meta`, so it survives a restart and is written in the same transaction as the run that tripped it.

## Check against the epics

Schema v1 read against the acceptance criteria of every epic: F01–F18 (issues #2–#16, #113, #118, #123); #1 is the M0 scaffold and stores nothing. For each epic the question was: can every AC be answered from the entities above, plus derivation and settings? Gaps are recorded here, not fixed here: schema v1 is a design, and the owning section's feature plan adds the column or table through a numbered migration (ADR-0010). Nothing below changes a feature's scope or an AC; where an AC cannot be met without a decision, the gap says so.

| Epic | Verdict | Gaps |
|---|---|---|
| F01 Sources and sync (#2) | Gaps | G4, G6, G7 |
| F02 Full queue and ranking (#3) | Gaps | G2, G3, G5 |
| F03 Focus (#4) | Gaps | G1, G2 |
| F04 Provenance and ownership (#5) | Covered | none (agent detection and risk are criteria and `pr_facts`; the accountable human is a platform field read at sync) |
| F05 Merge readiness and PR actions (#6) | Gaps | G1, G11 |
| F06 In-app review (#7) | Gaps | G8, G9 |
| F07 Conversations (#8) | Gaps | G11 |
| F08 Grouping and bulk actions (#9) | Gaps | G12, G16 |
| F09 Agentic review (#10) | Gaps | G10, G11 |
| F10 Auto-detect and auto-review rules (#11) | Covered | none (rules are criteria; "changed since the last reviewed commit" is `review_run.head_sha` against `changed_file.content_hash`; keep those revisions until superseded, see G9) |
| F11 Settings and scoped overrides (#12) | Covered | G18 (documentation only) |
| F12 Credentials (#13) | Gaps | G13 |
| F13 Local storage and local service (#14) | Covered | none (AC-F13-1.2 is the restore procedure in ADR-0010, T037) |
| F14 Team health and pilot (#15) | Gaps | G2, G15 |
| F15 Notifications, nudges and digest (#16) | Gaps | G14 |
| F16 Theming and brand packs (#113) | Covered | G16 (documentation only) |
| F17 Configurable views and criteria (#118) | Covered | G18 (documentation only); otherwise none (`criterion_version` keeps history for restore, disable and delete; AC-F17-5.3 is a performance budget, not a storage need) |
| F18 App shell (#123) | Gaps | G16 |

### Gaps

Severity: **blocks** means an AC cannot be met without the change; **adds** means the AC can be met by deriving the value, but the model does not say how, or the derivation is costly or fragile; **doc** means the data exists elsewhere and this file should say so; **resolved** means decided and applied above.

| # | Epic and AC | Need | Schema v1 today | Proposed fix | Section | Severity |
|---|---|---|---|---|---|---|
| G1 | F05 AC-F05-1.1, 2.4; F03 AC-F03-4.1 | The merge box: can it merge, is there a conflict, is auto-merge or auto-complete set, and why not | `pull_request` has state, refs, draft and timestamps; checks and policies are separate rows. A conflict and the platform's own "can merge" answer are in neither | Add `mergeable`, `merge_blocked_reason` and `auto_merge` (off, set, by whom) to `pull_request`, written by sync | `sync` | blocks |
| G2 | F02 AC-F02-1.3; F14 AC-F14-1.3; F03 AC-F03-6.6 | Waiting time against the SLA, pickup time, waiting on author versus on reviewer, and the Away list's "requests held since I left" | `reviewer_request` has `required`, vote and revision; no time. `revision.pushed_at` exists | Add `requested_at` and `removed_at` to `reviewer_request`; waiting intervals are derived from `change_event` ordered by `platform_at` (ADR-0011), business hours from settings | `sync`, `metrics` | blocks |
| G3 | F02 AC-F02-4.1; F04 AC-F04-3.2 | Search and show a linked work item by text and link | `work_item_link` has `priority` and `tags` only | Add `title`, `state` and `url` | `sync` | blocks |
| G4 | F01 AC-F01-6.2 | Match one person across platforms by email, and let the user confirm or unlink a link | `platform_account` has login, display, `is_me_for`, kind; no email; `person` links to accounts with no record of how | Add `email` (where the platform gives it) to `platform_account`, and an `account_link` row (`person_id`, `account_id`, `origin`: `email`, `user`, `seeded`; `confirmed_at`) so an unlink survives the next sync | `directory` | blocks |
| G5 | F02 AC-F02-6.1 to 6.3; F01 US6 | A team's repos and its platform team or group, which members and repos were seeded and which were added by hand, and conflicts to show | `team` and `membership` exist; the mapping to repos and to platform groups is only prose ("mapped to platform teams/groups and repos") | Add `team_repo` and `team_source_group` tables and an `origin` column (`seeded`, `manual`) with a `conflict` flag on `membership` and `team_repo`; a sync updates `seeded` rows and never touches `manual` ones | `directory` | blocks |
| G6 | F01 AC-F01-3.1, 3.2 | Last successful sync per source, last error, and the age of stale data | `sync_cursor` has the cursor and `last_cycle_at`; `rate_budget` has `reset_at`. A failed cycle and a successful one are not told apart | Add `last_success_at`, `last_error` and `last_error_at` to `sync_cursor` | `sync` | adds |
| G7 | F01 AC-F01-1.4; task T034 | The edition of a source (github.com, GitHub Enterprise Server, Azure DevOps Services or Server), its API version, an HTTPS proxy and a custom CA bundle | `source` has platform and base URL | Add `edition` and `api_version` to `source`; the proxy and CA bundle are Global-only settings (paths, not contents) | `sync`, `settings` | adds |
| G8 | F06 AC-F06-1.1, 1.3, 1.4; F18 AC-F18-1.2 | Line-comment drafts with their place, replies, and the one review (vote, summary) they submit as | `draft` has `owner_id`, `target`, text and caret; no location, kind, or review-level vote | Add `kind` (`line`, `reply`, `summary`), `thread_id`, `path`, `line`, `side` and `revision` to `draft`, and a `review_draft` row per (`owner_id`, `pr_key`) for the vote and summary | `review` | blocks |
| G9 | F06 AC-F06-3.1, 3.2 | What the user last reviewed, on GitHub (a head SHA) and on Azure DevOps (an iteration), and the file contents at that point | `review_mark` stores `head_sha`; `changed_file` is kept per revision | Store `revision` (head SHA or iteration id) in `review_mark`; retention keeps the `revision` and `changed_file` rows for each PR's last reviewed revision until a later review replaces them | `review`, `sync` | blocks |
| G10 | F09 AC-F09-3.8, 4.4 | The canary result per engine and version, at setup and on upgrade, blocking auto-review when it fails | `review_run.canary_ok_at` records it per run; the canary is not a property of a run | Add `engine_canary` (`engine_id`, `engine_version`, `app_version`, `passed`, `ran_at`, `detail`); `review_run` keeps a reference to the row it was admitted under | `agent-runner` | blocks |
| G11 | F09 AC-F09-2.1 to 2.3; F07 AC-F07-1.5; F05 AC-F05-2.3 | Link a finding to the comment it was posted as, record feedback reasons and undo, and compute the acted-on rate | `finding` has severity, place, title and body; `finding_feedback` has Useful, Wrong or Noise and `owner_id`. Neither says which action posted a finding | Add `posted_action_id` and `posted_ref` to `finding`; add `reason`, `updated_at` and `undone_at` to `finding_feedback`; acted-on rate is a view over both | `agent-runner` | blocks |
| G12 | F08 AC-F08-2.1 to 2.3, 3.3 | A bulk action's selection, which PRs it applied to, each skipped PR with its reason, the per-platform counts and the PRs left out by the cap of 5 | `action_batch` is listed in the entity table ("see below") but only `action` and `action_result` have SQL | Write `action_batch` (`id`, `owner_id`, `kind`, `selection` and `skipped` as JSON of pr_key and reason, `confirmed_at`, counts) and give `action.batch_id` its foreign key | `actions` | adds |
| G13 | F12 AC-F12-1.1, 6.2 | A GitHub App credential, and knowing a credential is a service or shared one so posting with it can be refused | `credential_ref.kind` lists `file`, `keychain`, `env`, `cli-login`, `ssh-key`, `ssh-agent`; nothing says personal or shared | Add kind `github-app` (locator holds app id, installation id and key file path); add `holder` (`personal`, `service`, `shared`), set by the user at setup because the platform cannot always tell, with `platform_account.kind` as a hint | `credentials` | blocks |
| G14 | F15 AC-F15-1.2, 2.2 | Exactly one notification per event, and quiet hours | `notification_log` is unique on (`kind`, `subject`, `local_day`) and the table does not say what `subject` holds for a real-time kind; if it is the PR, two different mentions on one PR in a day collapse into one | Make real-time kinds unique on `event_key` (the `change_event` id); keep (`kind`, `subject`, `local_day`) for the digest and for `nudge_log`; add `state` (`sent`, `held`, `suppressed`) and `held_until` for quiet hours | `notifications` | blocks |
| G15 | F14 AC-F14-2.1, 3.1, 3.2 | Reverts and reopens for the quality pair; the lab protocol's timings and the baseline | `baseline` and `metric_sample` exist; nothing records that a PR reverts another; lab timings have no home | Add `reverts_pr_key` to `pr_facts` (set from the revert commit or title rule); reopens come from `change_event`; add `kind` (`pilot`, `lab`) to `baseline` so the lab timings export with it | `facts`, `metrics` | adds |
| G16 | F18 AC-F18-3.5, 1.x; F16 AC-F16-1.x, 2.1; F08 AC-F08-1.1 | Where UI state lives: column widths per layout, appearance mode and brand pack, and the navigation stack. F08 also groups by stack | The model has no row for `shell` or `theming`; `pr_facts` has no relations although plan.md lists them | Say so here: appearance and widths are Global-only settings keys (`owner_id` through the cascade); the navigation stack lives in the URL and browser history, never the database; unsent text is a `draft`. Add `relations` (stack parent, children) to `pr_facts` | `settings`, `facts` | doc |
| G17 | All user-owned rows (ADR-0010, ADR-0019) | Which rows carry `owner_id` | Was unstated for `credential_ref`, `setting_override`, `review_run`, `cost_ledger`, `notification_log`, `nudge_log` and `prompt_preset` | **Resolved, 2026-12-16, PO decision:** everything the user creates or configures is user-owned and carries `owner_id`; the seven tables above now list it in the entity table. `clone` and `worktree` are machine-owned (no `owner_id`); platform cache rows are not owned | all | resolved |
| G18 | F11 AC-F11-4.1; F17 AC-F17-5.1 | What an export holds | The entity table does not say which entities are exportable. `credential_ref` rows are locators (paths), not secrets, but they are machine-specific | Define the export in `packages/shared`: settings and overrides (which include the `criteria` collection), `criterion_version` history and `prompt_preset`; exclude `credential_ref`, cache, derived and per-user state; scan it with `check:secrets` | `settings` | doc |

### What this means

- **Blocks** (G1 to G5, G8 to G11, G13, G14) must be settled before the feature plan of the owning section: they change a table the section creates. None needs an owner decision; each changes a column or adds a table and leaves scope and ACs as the epic says.
- **Adds** (G6, G7, G12, G15) can be settled in the feature plan.
- **Doc** (G16, G18) only need this file to say where the data lives.
- **Resolved** (G17): the PO decided on 2026-12-16 that everything the user creates or configures is user-owned and carries `owner_id` (see the Principal rule above).
