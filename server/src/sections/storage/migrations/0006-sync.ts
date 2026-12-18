import type { Migration } from '@prdash/contracts';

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

/** Migration 6, of the sync section (ADR-0010, ADR-0025: one file per migration; `index.ts` is generated from this folder). */
export const migration: Migration = { version: 6, section: 'sync', up: SYNC_V6 };
