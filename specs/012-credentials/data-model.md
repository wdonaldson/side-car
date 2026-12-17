# Data model: F12 Credentials

The tables F12 adds to schema v1 of [F00's data model](../000-architecture-foundation/data-model.md#entities-by-section), as a design, not migrations. The architecture data model already lists `credential_ref` and `credential_status`; this file fills them in and applies the open gap G13 (the `github-app` kind and the `holder`). **No column holds a secret.** A locator is a path, a keychain item name, a CLI name or an app id; the store refuses a row with a token-shaped value in any text column (in both adapters, through `assertNoSecret`), and a test inserts one into every text column. The port is the `credential-store` contract, and migration 12 makes the tables.

## Ownership

| Table | Owner (only writer) | Migration | Notes |
|---|---|---|---|
| `credential_ref`, `credential_status` | credentials | credentials schema (T003) | **owner_id** on `credential_ref` (G17): the user configures them |
| `source` (the `credential_ref_id` column) | sync | sync schema (T006, built) | F01 stores the choice the user made when adding a source; credentials owns the reference it points to |
| `platform_account` (the user's own account per source) | directory | directory schema (built) | F12 records the authenticated identity through `source_identity`; directory reads it and owns the account row (F01 plan D6) |

## `credential_ref` (owner: credentials)

| Column | Notes |
|---|---|
| `id` | ULID |
| `owner_id` | the local principal |
| `name` | what the user calls it ("contoso PAT file"); shown everywhere instead of the locator when space is short |
| `scope_ref` | the scope it applies to: a source id (`gh:github.com`), an org or project key (`ado:dev.azure.com/contoso/Payments`), or a repo key; the same keys as `scope_node.natural_key` |
| `purpose` | `api` or `git` (the `engine` purpose belongs to F09 and F10) |
| `kind` | `file` (a PAT file), `keychain`, `cli-login` (`gh`, `az`), `ssh-key`, `ssh-agent`, `api-token` (HTTPS git with the API credential of the same scope: the locator is that reference's id), `github-app` (G13: the locator holds the app id, the installation id and the private key file path) |
| `locator` | a path, an item name, a CLI name, an agent socket variable name, or the JSON of a `github-app` locator; validated per kind, at most 1,024 characters, and never a token (a value matching `TOKEN_PATTERNS` or containing a private key block is refused) |
| `holder` | `personal`, `service` or `shared` (G13): set by the user at setup; the posting rule reads it |
| `expires_at` | optional: a date the user recorded (a date is not a secret); the platform's own answer is in `credential_status` |
| `created_at`, `updated_at` | UTC ms |

Unique on (`owner_id`, `scope_ref`, `purpose`): one effective credential per scope and purpose. A scope with no row inherits the parent scope's (source, then project or organisation, then repo).

## `credential_status` (owner: credentials)

What the last Test and the last use said, with no secret in it.

| Column | Notes |
|---|---|
| `credential_ref_id` | primary key |
| `identity_login`, `identity_id` | who the platform says the credential is |
| `scopes` | JSON array of scope names the platform reported (names only) |
| `expires_at` | what the platform reported, UTC ms, or null |
| `perms_warning`, `perms_mode` | null, or `group-readable` or `world-readable`, and the mode as an octal string as chmod writes it (`0640`) |
| `last_test_at`, `last_result` | `ok`, `unavailable` (reference unreadable), `rejected` (the platform said no), `sso-required`, `no-access`, `unreachable`, `git-failed` |
| `last_result_detail` | one short phrase the user can act on; never text from a platform body |
| `git_result`, `git_repo` | `ok`, `failed` or `not-run`, and the repository the probe used |

## The posting identity (read, not stored)

`postingIdentity(scopeKey)` returns `{ ok: true, account: { login, platformUserId } }` when the effective `api` credential for that scope has `holder = 'personal'` and its identity matches the source's recorded account, otherwise `{ ok: false, reason }`: `shared-credential`, `service-credential`, `identity-unknown` or `no-credential`. It is a function over the two tables above and `source_identity`; it stores nothing.

## Relationships

```mermaid
erDiagram
    SOURCE ||--o{ CREDENTIAL_REF : "default for"
    SCOPE_NODE ||--o{ CREDENTIAL_REF : "override at"
    CREDENTIAL_REF ||--o| CREDENTIAL_STATUS : "last said"
    CREDENTIAL_REF ||--o| SOURCE_IDENTITY : "tests to"
```

## Events and Activity

- `credential.status.changed` (already in the contract's list of change events) is appended when `credential_status` changes in a way a user can see: a result, a warning, an expiry.
- Activity entries of kind `credentials` use the contract's `tested`, `expiring`, `failed` and `unavailable` events with the credential's id, never its locator when the locator is a path under the user's home (the id and the name are enough).

## Open points

- The `api-token` kind keeps HTTPS git on the API token. It is the only kind whose locator is another reference; deleting the API credential makes it `unavailable` (the panel says why) rather than deleting it.
- `holder` is chosen by the user; `platform_account.kind` (`person`, `service`, `bot`) is shown as a hint beside the choice and never decides it.
- `expires_at` on the reference and in the status are separate on purpose: the platform's answer wins in the warning when both exist, and a user-recorded date stands in for the platforms that say nothing (Azure DevOps).
