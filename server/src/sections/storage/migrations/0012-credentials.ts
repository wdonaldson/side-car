import type { Migration } from '@prdash/contracts';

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

/** Migration 12, of the credentials section (ADR-0010, ADR-0025: one file per migration; `index.ts` is generated from this folder). */
export const migration: Migration = { version: 12, section: 'credentials', up: CREDENTIALS_V12 };
