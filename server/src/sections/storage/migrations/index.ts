import type { Migration } from '@prdash/contracts';

/**
 * Schema migrations, forward-only and numbered across the whole app (ADR-0010). Each is tagged with the section that
 * owns its tables; a section adds its migrations here, in version order. Portable SQL only.
 */
export const STORAGE_V1 = `
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE migration_history (
  version     INTEGER PRIMARY KEY,
  section     TEXT NOT NULL,
  applied_at  INTEGER NOT NULL,
  app_version TEXT NOT NULL,
  backup_path TEXT
);
CREATE TABLE job (
  id               TEXT PRIMARY KEY,
  kind             TEXT NOT NULL,
  payload_version  INTEGER NOT NULL,
  payload          TEXT NOT NULL,
  dedupe_key       TEXT,
  principal_id     TEXT NOT NULL,
  state            TEXT NOT NULL,
  reason           TEXT,
  not_before       INTEGER NOT NULL,
  priority         INTEGER NOT NULL,
  attempt          INTEGER NOT NULL DEFAULT 0,
  interruptions    INTEGER NOT NULL DEFAULT 0,
  max_attempts     INTEGER NOT NULL,
  lease_owner      TEXT,
  lease_expires_at INTEGER,
  child_pid        INTEGER,
  child_started_at INTEGER,
  correlation      TEXT NOT NULL,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL
);
CREATE UNIQUE INDEX job_dedupe_open ON job(dedupe_key)
  WHERE state NOT IN ('succeeded','failed','cancelled','superseded','skipped');
CREATE INDEX job_ready ON job(state, not_before, priority, created_at);
CREATE TABLE worker_heartbeat (
  instance_id TEXT PRIMARY KEY,
  pid         INTEGER,
  started_at  INTEGER,
  beat_at     INTEGER NOT NULL,
  app_version TEXT NOT NULL,
  draining    INTEGER NOT NULL DEFAULT 0
);
`;

/**
 * `cost_ledger` (agent-runner, ADR-0015; data-model.md): append-only. The data-model columns, plus `pr_key`, `trigger`,
 * `note` and `resets_at` from the ledger domain (PO decision on #179). `scope_path` is the run's scope keys joined with
 * ' > ' (global first), so a prefix query answers spend per source, project or repo. `cost_basis` and `engine_id` are
 * nullable until the runner passes them at settlement.
 */
export const AGENT_RUNNER_V2 = `
CREATE TABLE cost_ledger (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, run_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('reserve','settle','release','adjust')),
  micros INTEGER NOT NULL,
  tokens_in INTEGER, tokens_out INTEGER, tokens_cache_r INTEGER, tokens_cache_w INTEGER, wall_ms INTEGER,
  cost_basis TEXT, billing_src TEXT NOT NULL,
  engine_id TEXT, model TEXT, rule_ids TEXT,
  scope_path TEXT NOT NULL, local_day TEXT NOT NULL, created_at INTEGER NOT NULL,
  pr_key TEXT NOT NULL,
  "trigger" TEXT NOT NULL CHECK ("trigger" IN ('unattended','manual')),
  note TEXT CHECK (note IS NULL OR note IN ('lost','plan-limit')),
  resets_at INTEGER
);
CREATE INDEX cost_ledger_day_scope ON cost_ledger(local_day, scope_path);
CREATE INDEX cost_ledger_run ON cost_ledger(run_id);
`;

/**
 * `activity_entry` (activity, ADR-0017): the Activity log. The text is the activity section's ACTIVITY_SCHEMA, copied here
 * because storage (tier 1) cannot import another section; a test in the activity section keeps the two equal.
 */
export const ACTIVITY_V3 = `CREATE TABLE activity_entry (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL,
  kind TEXT NOT NULL,           -- sync, agent-run, post, settings, criteria, credentials, notify, system
  at INTEGER NOT NULL,
  subject TEXT,                 -- pr_key, scope ref or source id
  summary TEXT NOT NULL,        -- rendered from data; never PR text beyond the stored title
  why TEXT,                     -- rule ids, criterion id@version, trigger event, or the click
  action_id TEXT,               -- for posts: the click that authorized it
  run_id TEXT, cost_micros INTEGER, duration_ms INTEGER,
  correlation TEXT NOT NULL,    -- JSON: reqId, cycleId, eventId, jobId, runId, actionId
  data TEXT NOT NULL            -- kind-specific JSON
);
CREATE INDEX activity_by_time ON activity_entry(owner_id, at);
CREATE INDEX activity_by_subject ON activity_entry(subject, at);`;

/** `setting_override` (settings, ADR-0006): the text is the settings section's SETTING_OVERRIDE_SCHEMA, kept equal by a test there. */
export const SETTINGS_V4 = `CREATE TABLE setting_override (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL,
  scope_ref TEXT NOT NULL,      -- natural key of the scope, e.g. gh:github.com/acme/api
  layer TEXT NOT NULL,          -- global, source, org, repo
  key TEXT NOT NULL,            -- <section>.<name>
  item_id TEXT NOT NULL DEFAULT '',  -- merge-by-id collections: the item; '' otherwise
  value TEXT NOT NULL,          -- JSON
  updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL,
  UNIQUE (owner_id, scope_ref, key, item_id)
);
CREATE INDEX setting_override_by_key ON setting_override(owner_id, key);`;

/**
 * `change_event` and `consumer_cursor` (storage, ADR-0011, F01 T005). `seq` is the local ingest order, assigned by the
 * adapter from a counter in `meta` (no autoincrement, ADR-0010), so it is never reused after a prune. `payload` is ids and
 * flags only (JSON text; the adapter enforces it). A duplicate `(source_id, event_key)` is ignored (`ON CONFLICT DO NOTHING`).
 */
export const STORAGE_V5 = `CREATE TABLE change_event (
  seq         INTEGER PRIMARY KEY,
  id          TEXT NOT NULL UNIQUE,
  source_id   TEXT NOT NULL,
  event_key   TEXT NOT NULL,
  kind        TEXT NOT NULL,
  pr_key      TEXT,
  platform_at INTEGER,
  ingested_at INTEGER NOT NULL,
  backfill    INTEGER NOT NULL CHECK (backfill IN (0, 1)),
  payload     TEXT NOT NULL,
  UNIQUE (source_id, event_key)
);
CREATE INDEX change_event_by_pr ON change_event(pr_key, seq);
CREATE INDEX change_event_by_ingest ON change_event(ingested_at);
CREATE TABLE consumer_cursor (
  name       TEXT PRIMARY KEY,
  seq        INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);`;

/**
 * The `sync` tables (F01 T006; specs/001-sources-and-sync/data-model.md). The platform cache is keyed by `pr_key`, with the
 * platform's stable id beside it (`UNIQUE (source_id, platform_id)`): a rename or transfer rewrites `pr_key` and the children
 * follow through `ON UPDATE CASCADE`, so the row, its children and its involvement stay. `pr_alias` keeps the old keys.
 * `ord` keeps the connector's order. Opaque JSON (labels, tags, paths, scopes, members) is text the adapter writes and reads
 * whole: nothing here is queried through JSON1 (ADR-0010). No column holds a credential. Removing a source cascades to
 * everything cached under it; the exclude flag is not a column (it is a setting, passed to reads as a port).
 */
export const SYNC_V6 = `CREATE TABLE source (
  id                 TEXT PRIMARY KEY,
  owner_id           TEXT NOT NULL,
  platform           TEXT NOT NULL CHECK (platform IN ('github', 'ado')),
  base_url           TEXT NOT NULL,
  edition            TEXT NOT NULL,
  display_name       TEXT NOT NULL,
  added_at           INTEGER NOT NULL,
  last_discovered_at INTEGER,
  access             TEXT NOT NULL CHECK (access IN ('ok', 'no-access', 'sso-required', 'unreachable'))
);
CREATE INDEX source_by_owner ON source(owner_id, added_at);
CREATE TABLE scope_node (
  natural_key    TEXT PRIMARY KEY,
  source_id      TEXT NOT NULL REFERENCES source(id) ON DELETE CASCADE,
  level          TEXT NOT NULL CHECK (level IN ('org', 'project', 'repo')),
  parent         TEXT,
  platform_id    TEXT NOT NULL,
  name           TEXT NOT NULL,
  default_branch TEXT,
  archived       INTEGER NOT NULL CHECK (archived IN (0, 1)),
  seen_at        INTEGER NOT NULL,
  access         TEXT NOT NULL CHECK (access IN ('ok', 'no-access', 'sso-required')),
  UNIQUE (source_id, platform_id)
);
CREATE INDEX scope_node_by_parent ON scope_node(source_id, parent);
CREATE TABLE pull_request (
  pr_key        TEXT PRIMARY KEY,
  source_id     TEXT NOT NULL REFERENCES source(id) ON DELETE CASCADE,
  scope_key     TEXT NOT NULL,
  platform_id   TEXT NOT NULL,
  repo          TEXT NOT NULL,
  number        INTEGER NOT NULL,
  author_id     TEXT NOT NULL,
  author_login  TEXT NOT NULL,
  author_name   TEXT,
  author_kind   TEXT NOT NULL,
  state         TEXT NOT NULL CHECK (state IN ('open', 'merged', 'closed')),
  draft         INTEGER NOT NULL CHECK (draft IN (0, 1)),
  title         TEXT NOT NULL,
  body          TEXT NOT NULL,
  base_ref      TEXT NOT NULL,
  head_ref      TEXT NOT NULL,
  head_sha      TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  closed_at     INTEGER,
  merged_at     INTEGER,
  mergeable     TEXT,
  labels        TEXT NOT NULL,
  fetched_at    INTEGER NOT NULL,
  stale_since   INTEGER,
  UNIQUE (source_id, platform_id)
);
CREATE INDEX pull_request_by_state ON pull_request(source_id, state, updated_at);
CREATE INDEX pull_request_by_scope ON pull_request(scope_key);
CREATE TABLE pr_alias (
  old_key  TEXT PRIMARY KEY,
  pr_key   TEXT NOT NULL REFERENCES pull_request(pr_key) ON UPDATE CASCADE ON DELETE CASCADE,
  moved_at INTEGER NOT NULL
);
CREATE INDEX pr_alias_by_pr ON pr_alias(pr_key);
CREATE TABLE revision (
  pr_key      TEXT NOT NULL REFERENCES pull_request(pr_key) ON UPDATE CASCADE ON DELETE CASCADE,
  revision_id TEXT NOT NULL,
  ord         INTEGER NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('head-sha', 'iteration')),
  sha         TEXT NOT NULL,
  pushed_at   INTEGER NOT NULL,
  force_push  INTEGER NOT NULL CHECK (force_push IN (0, 1)),
  PRIMARY KEY (pr_key, revision_id)
);
CREATE TABLE changed_file (
  pr_key      TEXT NOT NULL REFERENCES pull_request(pr_key) ON UPDATE CASCADE ON DELETE CASCADE,
  revision_id TEXT NOT NULL,
  path        TEXT NOT NULL,
  ord         INTEGER NOT NULL,
  status      TEXT NOT NULL,
  additions   INTEGER NOT NULL,
  deletions   INTEGER NOT NULL,
  old_path    TEXT,
  PRIMARY KEY (pr_key, revision_id, path)
);
CREATE TABLE thread (
  pr_key       TEXT NOT NULL REFERENCES pull_request(pr_key) ON UPDATE CASCADE ON DELETE CASCADE,
  platform_id  TEXT NOT NULL,
  ord          INTEGER NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('review', 'issue')),
  path         TEXT,
  line         INTEGER,
  side         TEXT,
  revision_id  TEXT,
  resolved     INTEGER NOT NULL CHECK (resolved IN (0, 1)),
  resolver_id    TEXT,
  resolver_login TEXT,
  resolver_name  TEXT,
  resolver_kind  TEXT,
  outdated     INTEGER NOT NULL CHECK (outdated IN (0, 1)),
  PRIMARY KEY (pr_key, platform_id)
);
CREATE TABLE comment (
  pr_key       TEXT NOT NULL,
  thread_id    TEXT NOT NULL,
  platform_id  TEXT NOT NULL,
  ord          INTEGER NOT NULL,
  author_id    TEXT NOT NULL,
  author_login TEXT NOT NULL,
  author_name  TEXT,
  author_kind  TEXT NOT NULL,
  body         TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  edited_at    INTEGER,
  in_reply_to  TEXT,
  PRIMARY KEY (pr_key, thread_id, platform_id),
  FOREIGN KEY (pr_key, thread_id) REFERENCES thread(pr_key, platform_id) ON UPDATE CASCADE ON DELETE CASCADE
);
CREATE TABLE reviewer_request (
  pr_key       TEXT NOT NULL REFERENCES pull_request(pr_key) ON UPDATE CASCADE ON DELETE CASCADE,
  reviewer_ref TEXT NOT NULL,
  ord          INTEGER NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('account', 'team', 'group')),
  login        TEXT NOT NULL,
  required     INTEGER NOT NULL CHECK (required IN (0, 1)),
  requested_at INTEGER,
  PRIMARY KEY (pr_key, reviewer_ref)
);
CREATE TABLE vote (
  pr_key         TEXT NOT NULL REFERENCES pull_request(pr_key) ON UPDATE CASCADE ON DELETE CASCADE,
  reviewer_ref   TEXT NOT NULL,
  revision_id    TEXT NOT NULL,
  ord            INTEGER NOT NULL,
  value          TEXT NOT NULL,
  platform_value TEXT NOT NULL,
  voted_at       INTEGER NOT NULL,
  stale          INTEGER NOT NULL CHECK (stale IN (0, 1)),
  PRIMARY KEY (pr_key, reviewer_ref, revision_id)
);
CREATE TABLE check_run (
  pr_key       TEXT NOT NULL REFERENCES pull_request(pr_key) ON UPDATE CASCADE ON DELETE CASCADE,
  revision_id  TEXT NOT NULL,
  name         TEXT NOT NULL,
  ord          INTEGER NOT NULL,
  state        TEXT NOT NULL,
  required     INTEGER NOT NULL CHECK (required IN (0, 1)),
  url          TEXT,
  started_at   INTEGER,
  completed_at INTEGER,
  PRIMARY KEY (pr_key, revision_id, name)
);
CREATE TABLE policy_requirement (
  pr_key         TEXT NOT NULL REFERENCES pull_request(pr_key) ON UPDATE CASCADE ON DELETE CASCADE,
  name           TEXT NOT NULL,
  ord            INTEGER NOT NULL,
  kind           TEXT NOT NULL,
  state          TEXT NOT NULL,
  blocking       INTEGER NOT NULL CHECK (blocking IN (0, 1)),
  required_paths TEXT,
  PRIMARY KEY (pr_key, name)
);
CREATE TABLE work_item_link (
  pr_key   TEXT NOT NULL REFERENCES pull_request(pr_key) ON UPDATE CASCADE ON DELETE CASCADE,
  ref      TEXT NOT NULL,
  ord      INTEGER NOT NULL,
  title    TEXT NOT NULL,
  state    TEXT NOT NULL,
  type     TEXT,
  priority INTEGER,
  tags     TEXT NOT NULL,
  url      TEXT,
  PRIMARY KEY (pr_key, ref)
);
CREATE TABLE pr_involvement (
  pr_key        TEXT NOT NULL REFERENCES pull_request(pr_key) ON UPDATE CASCADE ON DELETE CASCADE,
  account_id    TEXT NOT NULL,
  reason        TEXT NOT NULL CHECK (reason IN ('review-requested', 'team-review-requested', 'author', 'mentioned', 'code-owner', 'involved')),
  first_seen_at INTEGER NOT NULL,
  last_seen_at  INTEGER NOT NULL,
  PRIMARY KEY (pr_key, account_id, reason)
);
CREATE INDEX pr_involvement_by_account ON pr_involvement(account_id, last_seen_at);
CREATE TABLE sync_cursor (
  source_id    TEXT NOT NULL REFERENCES source(id) ON DELETE CASCADE,
  scope_key    TEXT NOT NULL,
  kind         TEXT NOT NULL,
  cursor_at    INTEGER,
  cursor_token TEXT,
  last_full_at INTEGER,
  overlap_ms   INTEGER NOT NULL,
  PRIMARY KEY (source_id, scope_key, kind)
);
CREATE TABLE rate_budget (
  source_id   TEXT PRIMARY KEY REFERENCES source(id) ON DELETE CASCADE,
  limit_total INTEGER NOT NULL,
  remaining   INTEGER NOT NULL,
  used        INTEGER NOT NULL,
  reset_at    INTEGER NOT NULL,
  resume_at   INTEGER,
  observed_at INTEGER NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('primary', 'secondary', 'retry-after'))
);
CREATE TABLE sync_cycle (
  id             TEXT PRIMARY KEY,
  source_id      TEXT NOT NULL REFERENCES source(id) ON DELETE CASCADE,
  started_at     INTEGER NOT NULL,
  finished_at    INTEGER,
  state          TEXT NOT NULL CHECK (state IN ('running', 'ok', 'partial', 'failed', 'skipped')),
  partial_reason TEXT,
  resume_at      INTEGER,
  prs_changed    INTEGER NOT NULL,
  events         INTEGER NOT NULL,
  api_calls      INTEGER NOT NULL,
  rate_remaining INTEGER,
  "trigger"      TEXT NOT NULL CHECK ("trigger" IN ('scheduled', 'manual', 'catch-up')),
  correlation_id TEXT NOT NULL
);
CREATE INDEX sync_cycle_by_source ON sync_cycle(source_id, started_at);
CREATE TABLE source_identity (
  source_id        TEXT PRIMARY KEY REFERENCES source(id) ON DELETE CASCADE,
  login            TEXT NOT NULL,
  platform_user_id TEXT NOT NULL,
  email            TEXT,
  email_verified   INTEGER CHECK (email_verified IN (0, 1)),
  display_name     TEXT,
  kind             TEXT NOT NULL,
  groups_readable  INTEGER CHECK (groups_readable IN (0, 1)),
  scopes_seen      TEXT NOT NULL,
  observed_at      INTEGER NOT NULL
);
CREATE TABLE source_group (
  source_id   TEXT NOT NULL REFERENCES source(id) ON DELETE CASCADE,
  group_ref   TEXT NOT NULL,
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('team', 'group')),
  parent      TEXT,
  members     TEXT,
  observed_at INTEGER NOT NULL,
  PRIMARY KEY (source_id, group_ref)
);`;

/**
 * `closed_pr` (activity, F02 US7): the final state of a PR the user took part in, fetched once when it closed. The text is
 * the activity section's CLOSED_PR_SCHEMA, copied here because storage (tier 1) cannot import another section; a test in
 * the activity section keeps the two equal.
 */
export const ACTIVITY_V7 = `CREATE TABLE closed_pr (
  owner_id TEXT NOT NULL,
  pr_key TEXT NOT NULL,
  platform TEXT NOT NULL,       -- github, ado
  repo TEXT NOT NULL,           -- org/repo, or project/repo
  number INTEGER NOT NULL,
  title TEXT NOT NULL,
  author TEXT NOT NULL,
  final_state TEXT NOT NULL,    -- merged, closed, completed, abandoned
  closed_at INTEGER NOT NULL,
  url TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,  -- the one final-state fetch
  snapshot TEXT NOT NULL,       -- JSON: comments, votes, ai, findings
  PRIMARY KEY (owner_id, pr_key)
);
CREATE INDEX closed_pr_by_closed ON closed_pr(owner_id, closed_at);`;

/**
 * `pr_interaction` (activity, F02 US7): what the user did on a PR, which decides whether a closed PR shows in History. The
 * text is the activity section's PR_INTERACTION_SCHEMA, copied here because storage (tier 1) cannot import another
 * section; a test in the activity section keeps the two equal.
 */
export const ACTIVITY_V8 = `CREATE TABLE pr_interaction (
  owner_id TEXT NOT NULL,
  pr_key TEXT NOT NULL,
  id TEXT NOT NULL,             -- a ULID
  kind TEXT NOT NULL,           -- viewed-file, commented, replied, approved, voted, requested-changes, merged, closed, abandoned, ai-review, snoozed, pinned, assigned
  at INTEGER NOT NULL,
  summary TEXT NOT NULL,
  PRIMARY KEY (owner_id, pr_key, id)
);
CREATE INDEX pr_interaction_by_pr ON pr_interaction(owner_id, pr_key, at);`;

/**
 * `search_doc` (ranking, F02 US4): the derived full-text index behind queue search. A PR's text is indexed as text, never
 * executed. `pr_key` is stored, not indexed, and names the cached PR (a rowid is not stable across a VACUUM). Rebuildable
 * from the cache at any time, so it is never a source of truth.
 */
export const RANKING_V9 = `CREATE VIRTUAL TABLE search_doc USING fts5(
  pr_key UNINDEXED,
  title,
  repo,
  number,
  author,
  work_item,
  comments,
  tokenize = 'unicode61 remove_diacritics 2',
  prefix = '2 3'
);`;

/**
 * The directory (F01 US6): accounts per source, people and their links, remembered unlinks, teams, memberships and the
 * repos an account sees. This is migration 10 as shipped; migration 11 drops `repo_access` again (nothing wrote or read it).
 */
export const DIRECTORY_V10 = `CREATE TABLE platform_account (
  source_id        TEXT NOT NULL REFERENCES source(id) ON DELETE CASCADE,
  platform_user_id TEXT NOT NULL,
  owner_id         TEXT NOT NULL,
  login            TEXT NOT NULL,
  display_name     TEXT,
  email            TEXT,
  email_verified   INTEGER CHECK (email_verified IN (0, 1)),
  kind             TEXT NOT NULL CHECK (kind IN ('person', 'service', 'bot')),
  is_me_for        TEXT,
  first_seen_at    INTEGER NOT NULL,
  last_seen_at     INTEGER NOT NULL,
  PRIMARY KEY (source_id, platform_user_id)
);
CREATE INDEX platform_account_by_owner ON platform_account(owner_id, source_id, login);
CREATE TABLE person (
  id           TEXT PRIMARY KEY,
  owner_id     TEXT NOT NULL,
  display_name TEXT NOT NULL
);
CREATE INDEX person_by_owner ON person(owner_id);
CREATE TABLE person_account (
  person_id        TEXT NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  source_id        TEXT NOT NULL,
  platform_user_id TEXT NOT NULL,
  owner_id         TEXT NOT NULL,
  link_kind        TEXT NOT NULL CHECK (link_kind IN ('email', 'user')),
  confirmed_at     INTEGER NOT NULL,
  PRIMARY KEY (person_id, source_id, platform_user_id),
  UNIQUE (source_id, platform_user_id),
  FOREIGN KEY (source_id, platform_user_id) REFERENCES platform_account(source_id, platform_user_id) ON DELETE CASCADE
);
CREATE INDEX person_account_by_owner ON person_account(owner_id);
CREATE TABLE link_refusal (
  owner_id   TEXT NOT NULL,
  source_a   TEXT NOT NULL REFERENCES source(id) ON DELETE CASCADE,
  user_a     TEXT NOT NULL,
  source_b   TEXT NOT NULL REFERENCES source(id) ON DELETE CASCADE,
  user_b     TEXT NOT NULL,
  refused_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, source_a, user_a, source_b, user_b)
);
CREATE TABLE team (
  id        TEXT PRIMARY KEY,
  owner_id  TEXT NOT NULL,
  source_id TEXT NOT NULL REFERENCES source(id) ON DELETE CASCADE,
  group_ref TEXT NOT NULL,
  name      TEXT NOT NULL,
  kind      TEXT NOT NULL CHECK (kind IN ('team', 'group')),
  parent    TEXT,
  UNIQUE (owner_id, source_id, group_ref)
);
CREATE TABLE membership (
  team_id          TEXT NOT NULL REFERENCES team(id) ON DELETE CASCADE,
  source_id        TEXT NOT NULL,
  platform_user_id TEXT NOT NULL,
  PRIMARY KEY (team_id, source_id, platform_user_id),
  FOREIGN KEY (source_id, platform_user_id) REFERENCES platform_account(source_id, platform_user_id) ON DELETE CASCADE
);
CREATE INDEX membership_by_account ON membership(source_id, platform_user_id);
CREATE TABLE repo_access (
  source_id        TEXT NOT NULL,
  platform_user_id TEXT NOT NULL,
  repo_key         TEXT NOT NULL,
  seen_at          INTEGER NOT NULL,
  PRIMARY KEY (source_id, platform_user_id, repo_key),
  FOREIGN KEY (source_id, platform_user_id) REFERENCES platform_account(source_id, platform_user_id) ON DELETE CASCADE
);
CREATE INDEX repo_access_by_repo ON repo_access(source_id, repo_key);`;

/**
 * Drops `repo_access` (F01 #445): no code wrote or read it, so the table only claimed a capability that did not exist.
 * Migration 10 stays as shipped (a merged migration is never edited); the directory section's DIRECTORY_SCHEMA is what 10 and 11
 * leave, and a test keeps them equal.
 */
export const DIRECTORY_V11 = `DROP INDEX repo_access_by_repo;
DROP TABLE repo_access;`;

/**
 * Credential references and what their last test said (F12 T003, data-model.md). Owned by `credentials`. A reference holds
 * where a secret is kept (a path, an item name, a tool, an app id), never the secret: the locator is capped at 1,024
 * characters, and the adapter refuses a row with a token-shaped value in any column. One reference per owner, scope and
 * purpose; a scope with no row inherits the next one up (resolved in code, not here). The status goes with its reference.
 */
export const CREDENTIALS_V12 = `CREATE TABLE credential_ref (
  id         TEXT PRIMARY KEY,
  owner_id   TEXT NOT NULL,
  name       TEXT NOT NULL,
  scope_ref  TEXT NOT NULL,
  purpose    TEXT NOT NULL CHECK (purpose IN ('api', 'git')),
  kind       TEXT NOT NULL CHECK (kind IN ('file', 'keychain', 'cli-login', 'ssh-key', 'ssh-agent', 'api-token', 'github-app')),
  locator    TEXT NOT NULL CHECK (length(locator) <= 1024),
  holder     TEXT NOT NULL CHECK (holder IN ('personal', 'service', 'shared')),
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (owner_id, scope_ref, purpose)
);
CREATE TABLE credential_status (
  credential_ref_id  TEXT PRIMARY KEY REFERENCES credential_ref(id) ON DELETE CASCADE,
  identity_login     TEXT,
  identity_id        TEXT,
  scopes             TEXT,
  expires_at         INTEGER,
  perms_warning      TEXT CHECK (perms_warning IS NULL OR perms_warning IN ('group-readable', 'world-readable')),
  perms_mode         TEXT,
  last_test_at       INTEGER,
  last_result        TEXT CHECK (last_result IS NULL OR last_result IN ('ok', 'unavailable', 'rejected', 'sso-required', 'no-access', 'unreachable', 'git-failed')),
  last_result_detail TEXT,
  git_result         TEXT CHECK (git_result IS NULL OR git_result IN ('ok', 'failed', 'not-run')),
  git_repo           TEXT
);`;

/**
 * `criterion_version` and `criterion_seen` (criteria, F17 T009): the append-only history of saved criteria and the one fact
 * the editor needs about use. The criteria section's CRITERIA_SCHEMA is this text; a test keeps the two equal.
 */
export const CRITERIA_V13 = `CREATE TABLE criterion_version (
  id            TEXT PRIMARY KEY,
  owner_id      TEXT NOT NULL,
  scope_key     TEXT NOT NULL,
  criterion_id  TEXT NOT NULL,
  version       INTEGER NOT NULL CHECK (version >= 1),
  value         TEXT NOT NULL,
  action        TEXT NOT NULL CHECK (action IN ('save','restore','import','reset','delete','disable')),
  restored_from INTEGER CHECK (restored_from IS NULL OR restored_from >= 1),
  saved_at      INTEGER NOT NULL,
  saved_by      TEXT NOT NULL,
  CHECK ((action = 'restore') = (restored_from IS NOT NULL)),
  UNIQUE (owner_id, criterion_id, scope_key, version)
);
CREATE TRIGGER criterion_version_no_update BEFORE UPDATE ON criterion_version
BEGIN SELECT RAISE(ABORT, 'criterion_version is append-only'); END;
CREATE TRIGGER criterion_version_no_delete BEFORE DELETE ON criterion_version
BEGIN SELECT RAISE(ABORT, 'criterion_version is append-only'); END;
CREATE TABLE criterion_seen (
  owner_id           TEXT NOT NULL,
  scope_key          TEXT NOT NULL,
  criterion_id       TEXT NOT NULL,
  first_evaluated_at INTEGER NOT NULL,
  last_matched_at    INTEGER,
  version            INTEGER NOT NULL CHECK (version >= 1),
  PRIMARY KEY (owner_id, scope_key, criterion_id)
);`;

/**
 * The `focus` tables (F03 T003): snooze, hide, follow_up, away_state and away_route. The focus section's FOCUS_SCHEMA is this
 * text; a test keeps the two equal.
 */
export const FOCUS_V14 = `CREATE TABLE snooze (
  id            TEXT PRIMARY KEY,
  owner_id      TEXT NOT NULL,
  pr_key        TEXT NOT NULL,
  until_kind    TEXT NOT NULL CHECK (until_kind IN ('author-push','checks-pass','reply-to-me','for-hours','tomorrow')),
  wake_at       INTEGER,
  base_head_sha TEXT,
  since_seq     INTEGER NOT NULL CHECK (since_seq >= 0),
  created_at    INTEGER NOT NULL,
  woke_at       INTEGER,
  woke_reason   TEXT CHECK (woke_reason IS NULL OR woke_reason IN ('event','time','fallback','undo','closed')),
  CHECK ((woke_at IS NULL) = (woke_reason IS NULL)),
  CHECK (until_kind NOT IN ('for-hours','tomorrow') OR wake_at IS NOT NULL)
);
CREATE UNIQUE INDEX snooze_one_active ON snooze(owner_id, pr_key) WHERE woke_at IS NULL;
CREATE INDEX snooze_by_pr ON snooze(pr_key);
CREATE TABLE hide (
  id         TEXT PRIMARY KEY,
  owner_id   TEXT NOT NULL,
  subject    TEXT NOT NULL CHECK (subject LIKE 'pr:%' OR subject LIKE 'alert:%'),
  until_at   INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  cleared_at INTEGER,
  CHECK (until_at > created_at)
);
CREATE UNIQUE INDEX hide_one_active ON hide(owner_id, subject) WHERE cleared_at IS NULL;
CREATE TABLE follow_up (
  id         TEXT PRIMARY KEY,
  owner_id   TEXT NOT NULL,
  pr_key     TEXT,
  note       TEXT NOT NULL CHECK (length(note) BETWEEN 1 AND 200),
  due_at     INTEGER,
  origin     TEXT NOT NULL CHECK (origin IN ('remind-me','not-me')),
  created_at INTEGER NOT NULL,
  done_at    INTEGER
);
CREATE INDEX follow_up_open ON follow_up(owner_id) WHERE done_at IS NULL;
CREATE TABLE away_state (
  id               TEXT PRIMARY KEY,
  owner_id         TEXT NOT NULL,
  started_at       INTEGER NOT NULL,
  until_at         INTEGER NOT NULL,
  backup_person_id TEXT NOT NULL,
  ended_at         INTEGER,
  ended_by         TEXT CHECK (ended_by IS NULL OR ended_by IN ('user','expired')),
  CHECK (until_at > started_at AND until_at - started_at <= 2592000000),
  CHECK ((ended_at IS NULL) = (ended_by IS NULL))
);
CREATE UNIQUE INDEX away_one_active ON away_state(owner_id) WHERE ended_at IS NULL;
CREATE TABLE away_route (
  away_id   TEXT NOT NULL REFERENCES away_state(id) ON DELETE CASCADE,
  pr_key    TEXT NOT NULL,
  routed_at INTEGER NOT NULL,
  action_id TEXT NOT NULL,
  PRIMARY KEY (away_id, pr_key)
);`;

/** F04 T003: who the platform lists as assigned and the trailer lines of the commits. NULL is not known; an empty JSON list is none. */
export const SYNC_V15 = `ALTER TABLE pull_request ADD COLUMN assignees TEXT;
ALTER TABLE pull_request ADD COLUMN commit_trailers TEXT;`;

/**
 * What the connector could read of the target branch's rules, and what each policy asks for (F05 T021): kept as JSON beside the PR and its
 * policies, parsed on read, never queried. A row written before this has neither: the merge rules are then "not read yet", never "none".
 */
export const SYNC_V16 = `ALTER TABLE pull_request ADD COLUMN merge_rules TEXT;
ALTER TABLE policy_requirement ADD COLUMN settings TEXT;
`;

export const MIGRATIONS: readonly Migration[] = [
  { version: 1, section: 'storage', up: STORAGE_V1 },
  { version: 2, section: 'agent-runner', up: AGENT_RUNNER_V2 },
  { version: 3, section: 'activity', up: ACTIVITY_V3 },
  { version: 4, section: 'settings', up: SETTINGS_V4 },
  { version: 5, section: 'storage', up: STORAGE_V5 },
  { version: 6, section: 'sync', up: SYNC_V6 },
  { version: 7, section: 'activity', up: ACTIVITY_V7 },
  { version: 8, section: 'activity', up: ACTIVITY_V8 },
  { version: 9, section: 'ranking', up: RANKING_V9 },
  { version: 10, section: 'directory', up: DIRECTORY_V10 },
  { version: 11, section: 'directory', up: DIRECTORY_V11 },
  { version: 12, section: 'credentials', up: CREDENTIALS_V12 },
  { version: 13, section: 'criteria', up: CRITERIA_V13 },
  { version: 14, section: 'focus', up: FOCUS_V14 },
  { version: 15, section: 'sync', up: SYNC_V15 },
  { version: 16, section: 'sync', up: SYNC_V16 },
];
