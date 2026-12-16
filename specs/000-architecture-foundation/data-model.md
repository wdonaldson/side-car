# Data model: F00 Architecture foundation

Schema v1 as a design, not migrations. Feature plans add columns and tables through numbered migrations owned by their section ([ADR-0010](../../docs/adr/0010-storage-ports-ids-and-migrations.md)).

## Rules

- **State is stored normalized and derived on change.** The platform is the truth for PR data; the app caches it. The event log triggers recomputation and feeds metrics; it is not the source of current state.
- **Ids.** App rows use a ULID `id` (text, 26 chars). Platform entities use a **natural key** plus the platform's stable id, never a display name:
  - source: `gh:github.com`, `ado:dev.azure.com/contoso`
  - repo: `gh:github.com/<nodeId>` (GitHub node id), `ado:dev.azure.com/contoso/<repoGuid>`
  - PR (`pr_key`): `gh:github.com/acme/api#123`, `ado:dev.azure.com/acme/Proj/api!456`, with the platform id kept alongside so renames and transfers keep history.
- **Ownership.** Every table has one owning section, the only one that writes it (enforced by repository ports). Others read through that section's `index.ts`.
- **Principal.** Every request and job carries a `Principal` (`{ id, kind: 'local' }` in phase 1; a ULID made at first start). **User-owned rows carry `owner_id`** = principal id. Platform cache rows do not. There is no `tenant_id`.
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
| credentials | `credential_ref` | id | scope_ref, kind (`file`, `keychain`, `env`, `cli-login`, `ssh-key`, `ssh-agent`), locator (path or item name, never the value), purpose (`api`, `git`, `engine`) |
| credentials | `credential_status` | credential_ref_id | identity_login, scopes, expires_at, perms_warning, last_test_at, last_result |
| settings | `setting_override` | id; unique (scope_ref, key, item_id) | value (JSON), layer, updated_at, updated_by (principal) |
| settings | key registry | (code) | `SettingDefinition`: key, schema, default, minScope, globalOnly, combine, tab, since |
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
| agent-runner | `review_run` | id | job_id, pr_key, head_sha, engine_id, model requested/used, preset hash, prompt hash, trigger (rule ids, manual, bulk), billing_src, cost_basis, state, ai_state, stale, canary_ok_at, run_dir |
| agent-runner | `finding`, `finding_feedback` | id | severity, path:line, title, body; feedback Useful/Wrong/Noise, **owner_id** |
| agent-runner | `cost_ledger` | id | see below |
| agent-runner | `prompt_preset` | id | name, template, version |
| review | `viewed_mark` | (owner_id, pr_key, path) | content_hash viewed, viewed_at |
| review | `review_mark` | (owner_id, pr_key) | last reviewed head_sha |
| review | `draft` | id | **owner_id**, target, text, caret |
| ranking | (derived) | | score + contributions, FTS index |
| focus | `snooze`, `hide`, `follow_up`, `away_state` | id | **owner_id**, subject, until / conditions |
| actions | `action`, `action_batch`, `action_result` | id (= action id) | see below |
| notifications | `notification_log`, `nudge_log` | id; unique (kind, subject, local_day) | channel, sent_at |
| service | launch token | not stored in the DB: memory + `<dataDir>/run/token` (0600) | |
| workspace | `clone`, `worktree` | id | remote match, path, pr_key, last_used_at, size_bytes |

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

```sql
CREATE TABLE cost_ledger (
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('reserve','settle','release','adjust')),
  micros INTEGER NOT NULL,
  tokens_in INTEGER, tokens_out INTEGER, tokens_cache_r INTEGER, tokens_cache_w INTEGER, wall_ms INTEGER,
  cost_basis TEXT NOT NULL,      -- engine-estimate, computed-list-price, user-rate, none
  billing_src TEXT NOT NULL,     -- subscription, api-key, azure, local-compute, ci, unknown
  engine_id TEXT NOT NULL, model TEXT, rule_ids TEXT,
  scope_path TEXT NOT NULL,      -- prefix-queryable: gh:github.com/contoso/payments
  local_day TEXT NOT NULL, created_at INTEGER NOT NULL
);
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
