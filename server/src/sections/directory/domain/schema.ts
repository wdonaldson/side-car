// The directory's tables (F01 US6, data-model.md "Directory"). The port types live in @prdash/contracts
// (directory-store.ts) so the SQLite adapter in `storage` can implement them; this section ships the table definitions
// and the in-memory adapter. Nothing here imports a database.

/** The tables, in the order the migration makes them. A test keeps the list in step with the schema. */
export const DIRECTORY_TABLES = ['platform_account', 'person', 'person_account', 'link_refusal', 'team', 'membership', 'repo_access'] as const;

/**
 * The tables for the storage section's migration (portable SQL, ADR-0010). Owned by `directory`, numbered by the runner.
 * `platform_account` is what a platform says about an account; `person` is one human however many accounts they have, and
 * `person_account` says which accounts belong to whom and why (`email`: a verified email matched; `user`: the user said so).
 * An account is in at most one person. `link_refusal` remembers a pair the user unlinked so the same email match is not made
 * again. Teams are seeded from what a credential can read; membership is by account because an account with no link has no
 * person. Removing a source cascades to everything the directory holds for it. No column holds a credential.
 */
export const DIRECTORY_SCHEMA = `CREATE TABLE platform_account (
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
