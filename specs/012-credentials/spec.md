# Feature Specification: F12 Credentials

**Feature Branch**: `f12-credentials` (the planning PR is `f12-credentials-plan`)

**Created**: 2026-12-17

**Status**: Specified (planned, not started: tasks are not yet sub-issues)

**Input**: Epic #13, pulled with `/speckit-github-pull 13`

## Source *(mandatory)*

- **Epic**: [#13](https://github.com/wdonaldson/side-car/issues/13), pulled 2026-12-17 (snapshot in `github/`)
- **Milestone(s)**: M1 (per source), M4 (project and repo overrides)
- **Walkthrough**: [`#tab=settings&scope=global&stab=creds`](../../docs/learn/review-queue.html#tab=settings&scope=global&stab=creds) and [`#tab=settings&scope=ado-eng/Billing&stab=creds&adv=1`](../../docs/learn/review-queue.html#tab=settings&scope=ado-eng/Billing&stab=creds&adv=1)
- **Plan, data model, tasks**: [plan.md](plan.md), [data-model.md](data-model.md), [tasks.md](tasks.md). The epic's Execution block and the board status are not written yet: that waits for the owner's review of the plan.

## Constitution check *(mandatory)*

- **I. An approval means a person read the change**: N/A. Credentials never approve anything. They decide *who* a later approval is posted as (US6) and refuse a shared account.
- **II. AI is advisory**: N/A. An engine's credential is F09/F10's; this feature supplies the same reference model and never puts a secret in a prompt.
- **III. GitHub holds the scope; the loop closes there**: the ACs below are the epic's, with its IDs and wording. Where the epic and an ADR disagree (the pasted-key line of ADR-0005, the GitHub App, ADO Server) the spec lists it under open questions and the owner fixes the epic first. No sub-issue is created by this plan.
- **IV. Nothing posts without a click**: this feature never posts. AC-F12-6.2 makes the rule stronger: a post with a service or shared credential is refused, and the user's own credential is the only one that can post.
- **V. Safe by construction**: this is the feature the rule is about. Secrets by reference (ADR-0005); read at use and kept in a `Secret` for one call; never in the database, logs, errors, prompts, exports, API responses, screenshots or the UI; a token-shaped value is refused as a reference; loose file permissions warn; every child process gets a minimal environment.
- **VI. Both platforms or it isn't done**: every method is proven for GitHub and Azure DevOps against the mocks, or the spec says why not (GitHub has no Entra login and no `az`; Azure DevOps has no GitHub App). Editions in v0.1: github.com, Enterprise Cloud, Enterprise Server, Azure DevOps Services.
- **VII. Built to grow**: a credential kind is a registered extension behind one `CredentialKind` port, so a new method (a different keychain, a cloud secret store) is one adapter and its tests; the editions are the same `edition` profile F01 uses.
- **VIII. Calm by default**: a problem is a state on the source ("expires in 6 days", "key file readable by others", "sign-in expired"), not a dialog. An expiring PAT is a Critical system item only when PRs depend on it.
- **IX. Evidence over assertion**: every AC has a tagged proof ([plan.md](plan.md#proof-for-every-ac)); the add and test flow and the overview are shown by screenshots from the running app on fixture data, and the no-secret scan runs on the database, logs, exports and API responses.
- **X. Proven by section** and **XI. Transparent by default**: `credentials` has a logger namespace (`prdash:credentials`), a unit suite written test-first and a proof suite; Test, expiry warnings and failures write Activity `credentials` entries with the credential's name and never its value.
- **XII. Every screen, every device**: the Credentials panel is built from the shared layout primitives and proven at 390, 768 and 1440 with 44 px targets.

## Visuals *(mandatory for anything a user sees)*

| View | What it shows |
|---|---|
| ![Settings, Credentials](../../docs/visuals/F12-credentials/settings-credentials.png) | Global overview: every source and override with its API and git access, status and expiry, plus Test and Edit. Deep link `#tab=settings&scope=global&stab=creds`. |
| ![A project override](../../docs/visuals/F12-credentials/settings-credentials-project.png) | A project-level credential override. Deep link `#tab=settings&scope=ado-eng/Billing&stab=creds&adv=1`. |

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Point at what I already have (Priority: P1)

A reviewer points the app at a PAT file, a keychain item, a `gh` or `az` login, an SSH key file or ssh-agent, and never pastes a secret. The app reads the secret when it needs it and holds it for one call.

**Why this priority**: no source can sync without it, and it is where a mistake costs the most.

**Independent Test**: configure each method against the mock GitHub and Azure DevOps servers with temporary files, a fake keychain and fake CLIs, and make one authenticated call with each; then scan the database, logs, exports and API responses for the token.

**Acceptance Scenarios**:

- **AC-F12-1.1** **Given** each method (gh CLI login, PAT file, PAT in keychain, GitHub App; ADO PAT file, keychain, `az login`; SSH key file, ssh-agent, HTTPS with the API PAT), **when** configured, **then** it works against fixture or recorded responses. **The GitHub App method is deferred (owner decision, 2026-12-17, recorded on #13): it is not in v0.1, and GitHub is covered by the `gh` login, a PAT file and the keychain until a later release. The proof for this AC runs over the other methods.**
- **AC-F12-1.2** **Given** the credential form, **when** rendered, **then** there is no field that accepts a pasted secret; keychain entries are created by the OS prompt.
- **AC-F12-1.3** **Given** any credential, **when** the database, logs, exports and API responses are scanned, **then** no secret appears (`check:secrets` and a test).

### User Story 2 - Test a source (Priority: P1)

A reviewer tests a source and sees who the credential is, what it can do, whether git works, and when it expires.

**Independent Test**: Test against each mock scenario (good token, expired token, SSO required, a repo the token cannot read) and read the result through the API and the panel.

**Acceptance Scenarios**:

- **AC-F12-2.1** **Given** Test on a source, **when** run, **then** it calls the API (identity, scopes) and does a `git ls-remote`, and shows the result.

### User Story 3 - Override for a project or a repo (Priority: P2, M4)

A reviewer gives one project its own PAT, or one repository a read-only deploy key.

**Independent Test**: two sources' worth of repos on the mocks, an override on one project and one repo, and the request log of the mock showing which credential each repo's calls used.

**Acceptance Scenarios**:

- **AC-F12-3.1** **Given** a project override, **when** that project's repos sync, **then** it is used for them only; a repo override for that repo only.

### User Story 4 - Warnings before it breaks (Priority: P1)

A reviewer is told before a PAT expires and when a key file is readable by other users.

**Independent Test**: a file with mode 0644 and a token whose expiry the mock reports as 10 days away, with a fixed clock.

**Acceptance Scenarios**:

- **AC-F12-4.1** **Given** a group- or world-readable PAT or key file, **when** loaded, **then** a warning shows on the source.
- **AC-F12-4.2** **Given** a known PAT expiry within 14 days, **when** the app runs, **then** a warning shows on the source and as a Critical system item if PRs depend on it.

### User Story 6 - Posting as yourself (Priority: P1)

Everything the app posts goes out as the user's own account, never a shared or service account, and "me" is the user's own account even when a project syncs through a service account.

**Independent Test**: one source with a personal credential and one scope that syncs through a service-account credential; ask for the posting identity of each.

**Acceptance Scenarios**:

- **AC-F12-6.1** **Given** each source, **when** set up, **then** the user's own platform account is recorded separately from the credential used to sync (`platform_account`), and "requested from me", mentions and ownership use the user's account.
- **AC-F12-6.2** **Given** a scope whose credential is a service account or a shared token, **when** the user tries to comment, vote, merge or reassign, **then** the app refuses with "Add your personal credential to post here" and offers to add one; it never posts as the service account.
- **AC-F12-6.3** **Given** any confirmation dialog for a post, **when** shown, **then** it names the account that will post.

(There is no User Story 5 in the epic; the numbering is kept.)

### Edge Cases

- A passphrase-protected key goes through ssh-agent; the app never asks for the passphrase. If the key is encrypted and the agent does not hold it, Test says so and how to add it (`ssh-add`).
- A PAT file is replaced on disk: the next sync uses the new one. The secret is read at each call, never cached across calls, so there is nothing to invalidate.
- A reference is a token: a value shaped like a token typed where a path or an item name belongs is refused, not stored and not echoed.
- The file is missing, unreadable or empty: the source shows "credential unavailable" with the reference and the reason, and sync waits for it (the job queue's `credential` wait) instead of failing.
- A `gh` or `az` login has expired: Test says which command to run; the app never runs a login for the user.
- SSO: a 403 that asks for SSO authorisation says which organisation and what to do (F01 T032 supplies the message; Test shows it).
- The token authenticates but cannot read a repository: the scope shows "No access" with the repository, and Test lists it.
- Two sources use the same PAT file: each is its own reference; removing one never deletes the other's.
- Windows: not built in v0.1 (the build is Chromium on Linux and macOS); a Windows keychain adapter is a later adapter behind the same port.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: A credential MUST be a reference (kind, locator, purpose, holder) and never a secret. The kinds are `file`, `keychain`, `cli-login`, `ssh-key`, `ssh-agent`, `api-token` (HTTPS git with the API credential) and `github-app`.
- **FR-002**: The secret MUST be read at the moment of use, held in a `Secret` for the length of one call, and handed only to the HTTP client or the child process that needs it. It MUST NOT be cached across calls; the one exception is a GitHub App's installation token, which is short-lived, held in memory until a minute before it expires and never written anywhere.
- **FR-003**: The UI and the API MUST NOT accept, return or display a secret. A locator that looks like a token MUST be refused (`TOKEN_PATTERNS`).
- **FR-004**: Keychain entries MUST be created by the OS (its own prompt or tool); the app only names an existing item.
- **FR-005**: Test MUST call the platform's identity route and report the identity, the token's scopes and, where the platform says it, the expiry; MUST run `git ls-remote` with the credential's git access against one repository of the source; and MUST say what failed in words and what to do.
- **FR-006**: A credential MUST be resolved for a scope by the most specific override: repo, then project or organisation, then source. An override applies to its scope only.
- **FR-007**: The app MUST warn when a referenced file is readable by group or others, and 14 days before a known expiry; the expiry is what the platform reports or what the user records on the reference (a date is not a secret).
- **FR-008**: Each credential MUST carry a holder (`personal`, `service` or `shared`), set by the user at setup because the platform cannot always say. Posting MUST be allowed only with a `personal` credential, and MUST be refused otherwise with "Add your personal credential to post here".
- **FR-009**: The authenticated account of each source MUST be recorded apart from the credential, so "me" does not change when a scope syncs through another credential.
- **FR-010**: Every child process MUST get an allowlisted environment, no shell, a fixed argument list and a timeout; stdout and stderr MUST be scrubbed before they are logged.
- **FR-011**: A credential's status (last test, identity, scopes, expiry, permission warning, result) MUST be stored without any secret, change events MUST announce a change (`credential.status.changed`), and Activity MUST record Test, expiry and failures.

### Key Entities

See [data-model.md](data-model.md): `credential_ref`, `credential_status`, the `holder` and `github-app` additions of G13, and what the section reads from `source`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-F12-1** Zero secrets found by the scanner across the pilot's exports and diagnostics bundles. (The epic's. This feature holds it in CI with a seeded canary: a recognisable fake token in each kind of credential, scanned for in the database file, every log line, an export and every API response of the add, test and sync flows.)

## Platform notes *(when GitHub and Azure DevOps differ)*

| | GitHub | Azure DevOps |
|---|---|---|
| API access | `gh` login, PAT file, PAT in the OS keychain, GitHub App | PAT file, PAT in the OS keychain, Entra ID (`az login`) |
| Git access | SSH key file, ssh-agent, or HTTPS with the API token | the same three |
| Token scopes | `x-oauth-scopes` for classic tokens; fine-grained tokens list none | not reported; the Test calls the routes the app needs and says which are refused |
| Expiry | `github-authentication-token-expiration` response header on tokens that expire | not reported to a PAT; the user may record it. `az login` tokens renew themselves |
| SSO | a 403 with `x-github-sso` names the organisation | not applicable |
| Editions in v0.1 | github.com, Enterprise Cloud (data-residency hosts), Enterprise Server | Services |

**Editions and auth (owner's decision, 2026-12-16, [#145](https://github.com/wdonaldson/side-car/issues/145))**: v0.1 is GitHub.com, Enterprise Cloud, Enterprise Server and Azure DevOps Services. Azure DevOps Server is later, behind the same `edition` seam. GitHub's API does not accept SSH keys, so GitHub's API access is a token (a `gh` login, a fine-grained PAT, or an App). HTTPS proxy, custom CA bundles and the SSO message are F01 T032's shared dispatcher; Test goes through it.

## Backlog *(mandatory)*

Sub-issues of the epic today (snapshot [github/issues.json](github/issues.json)); [tasks.md](tasks.md) splits them further. None of the new tasks is an issue yet.

| Issue | Slice | Milestone | ACs |
|---|---|---|---|
| #29 | Credential references: PAT file, keychain, CLI login, SSH key, ssh-agent | M1 | AC-F12-1.1, 1.2, 1.3, 4.1, 4.2 (mapped here; the issue lists criteria without ids: all reference kinds, permission warnings, expiry, logger redaction, the secret scan) |
| #30 | Settings → Credentials: add a source, test, status and expiry | M1 | AC-F12-1.2, 2.1, 4.1, 4.2 (mapped here; the issue's "Browse for files" is decided as a path field with live checks in v0.1, a picker later) |
| #75 | Credential overrides per project and repo | M4 | AC-F12-3.1 (its criteria also name the global overview of sources and overrides, built in M1 as T017 and extended with overrides in T027, and Test per scope, T028) |
| #133 | Renew PAT lands on the right credential with a Renew action | M1 | UX-02 (no AC id of its own; it extends AC-F12-4.2) |

Not covered by any sub-issue today: US6 (AC-F12-6.1 to 6.3: the holder, the posting identity and the refusal), the proofs and docs tasks (the GitHub App method of AC-F12-1.1 is deferred out of v0.1, T011). [tasks.md](tasks.md) proposes them. #29 blocks F01's T036 (#306) and T042 (#380) and the connectors' integration (#36, #37, #38, #234).

## Out of scope

- A field that takes a pasted secret, in any form. The epic forbids it (AC-F12-1.2); the OS creates keychain entries.
- Azure DevOps Server (the on-premises half of #145): after v0.1.
- The GitHub App as a way to sign in (the `github-app` method of AC-F12-1.1, T011): deferred by the owner on 2026-12-17, to a later release. Its kind stays in the registry and the schema's list of kinds so a later release adds it without a migration, but v0.1 builds no adapter and the add flow does not offer it.
- Environment variables as a kind (`env`): out by the owner's decision of 2026-12-17. There is no `env` kind in the registry or the schema.
- A Windows keychain adapter and Windows-specific file permission checks: later adapters behind the same ports.
- Engine and licence credentials (F09, F10): they use this section's reference model and the same `Secret` handling, and build their own settings.
- Rotating a token for the user, or creating a PAT: the app links to the platform's page and records the new reference or expiry.
- Posting itself, voting, merging: M2, through `actions`. This feature supplies the posting identity and the refusal.

## Assumptions

- `Secret`, token redaction and the namespaced logger exist in `@prdash/core` (F00); the job queue has the `credential` wait; `TokenSource` is in the connector contract. Nothing here changes them.
- The mock GitHub already serves git over HTTP with Basic auth and the faults `expired-token` and `sso-required`; the mocks and their request log are enough to prove every API path. SSH is proven with a fake `ssh` program that checks its arguments (no real sshd in CI).
- The OS keychain is reached through the platform's own tool (`security` on macOS, `secret-tool` on Linux), so no native module is added; tests use a fake keychain.
- One local principal (phase 1): `credential_ref` carries `owner_id`.
- ADR-0006's scope tree gives the scope chain; this section takes the chain as a list of scope keys and does not import `settings`.

## Open questions *(carried from the epic, and new)*

All six questions are decided.

1. **Pasted keys, ADR-0005 versus AC-F12-1.2.** ADR-0005 says a key pasted in the UI is written straight to the keychain; the epic's AC says no field accepts a pasted secret and the OS creates the entry. **Decided by the owner (2026-12-17):** no field accepts a pasted secret; AC-F12-1.2 stands and ADR-0005 is amended to match (done in the first build PR, T001).
2. **The GitHub App.** **Decided by the owner (2026-12-17, recorded on #13): deferred, not in v0.1.** AC-F12-1.1 lists it and the platform note says "later"; T011 is deferred and its issue (#519) moves to a later milestone. The AC is proved over the other methods.
3. **Browse for files.** **Decided at the gate review (2026-12-17):** v0.1 has a path field with live checks (exists, readable, mode); a picker comes later. #30's "Browse for files" criterion is met by the live checks until then.
4. **Environment variables as a kind.** **Decided by the owner (2026-12-17, recorded on #13): out of v0.1.** There is no `env` kind in the registry or the schema; it stays in the out-of-scope list.
5. **Where Test lives.** **Confirmed at the gate review (2026-12-17):** Test is a use case in `sync`'s sources service (credentials is tier 1 and cannot call connectors); `credentials` supplies the git probe and the status store.
6. **A holder the user can change.** **Decided at the gate review (2026-12-17):** the user sets the holder, with `platform_account.kind` as a hint only, and a one-time confirmation ("this account posts as you") is enough.
