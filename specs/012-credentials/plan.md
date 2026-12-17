# Implementation Plan: F12 Credentials

**Branch**: `f12-credentials` | **Date**: 2026-12-17 | **Spec**: [spec.md](spec.md) | **Epic**: [#13](https://github.com/wdonaldson/side-car/issues/13)

**Input**: [spec.md](spec.md), the F00 foundation and F01 as built on `main`, [skills/prdash-security](../../skills/prdash-security/SKILL.md), ADRs [0003](../../docs/adr/0003-claude-p-in-worktrees.md), [0005](../../docs/adr/0005-secrets-by-reference.md), [0006](../../docs/adr/0006-settings-scope-cascade.md), [0010](../../docs/adr/0010-storage-ports-ids-and-migrations.md), [0013](../../docs/adr/0013-extension-registry-and-versioning.md), [0017](../../docs/adr/0017-logging-correlation-and-activity.md), [0022](../../docs/adr/0022-mock-platforms-engine-and-storybook.md).

**Status**: proposed for the owner's review. Nothing here is a sub-issue yet.

## Summary

F12 fills the empty `credentials` section (tier 1) and its web half:

1. **Server**: a reference model (`credential_ref`, `credential_status`), seven kinds behind one `CredentialKind` port, a `TokenSource` per reference that reads the secret at the moment of use, a git-access builder and probe, file-permission and expiry checks, the scope resolution for overrides, and the posting identity rule (US6).
2. **Web**: Settings → Credentials: the overview (every source and override with effective API and git access, status, expiry), the add flow, Test, Renew, and the overrides view (M4).
3. **Cross-section seams**: sync's `SourceCredentials` port is implemented here (it is what unblocks F01 T036 and T042); sync's sources service runs Test (it holds the connectors, which `credentials` may not import); the connectors report scopes and expiry through an additive contract change.

What exists: `Secret`, the token redaction and the namespaced logger (`@prdash/core`); `TokenSource` in the connector contract; the `credential` wait in the job queue; the Activity `credentials` entry kind and the `credential.status.changed` event kind; `SourceCredentials` in sync and `noCredentials` in the worker wiring; the mock GitHub's Basic-auth git endpoint and its `expired-token` and `sso-required` faults; the `credentials` section declared in `sections.json`. What does not: any table, any adapter, any API route, any panel, and the connector's report of scopes and expiry.

## Technical Context

**Language/Version**: TypeScript 5.x strict on Node.js 22; the existing npm workspace.

**Primary Dependencies**: none new. Child processes use `node:child_process` (`execFile`, never a shell); file checks `node:fs`; the GitHub App's RS256 JWT uses `node:crypto`. The OS keychain is reached through the platform's own tool (`security`, `secret-tool`), not a native module, so `check:licences` and `check:deps` have nothing to add.

**Storage**: SQLite through the storage ports; `credential_ref` and `credential_status` in one numbered migration, written only by `credentials` through a repository port in the `UnitOfWork` ([data-model.md](data-model.md)).

**Testing**: Vitest per section, test-first for the pure logic (locator validation, the scope chain, the permission and expiry rules, the posting rule, the argument and environment builders); temporary files with set modes, a fake keychain and fake `gh`, `az`, `ssh` and `ssh-add` programs for the adapters; integration suites over the two mock servers in `server/test/`; Playwright for the panel at 390, 768 and 1440. No live platform and no real keychain in CI.

**Target Platform**: as F00. Linux (CI) and macOS (the developer's machine) are built; Windows is a later adapter.

**Performance Goals**: none of its own. A `getToken()` is a file read or a short child process and runs once per request or poll, never per row.

**Constraints**: no secret outside a `Secret` and one call; no shell; allowlisted child environment; no network of its own (Test goes through the connectors and git); the API never returns a locator that is a path under the user's home to a non-local principal (phase 1 has one, so this is a seam, not a rule to prove yet).

**Scale/Scope**: a handful of sources, tens of overrides.

## Constitution Check

See the [spec's table](spec.md#constitution-check-mandatory). The load-bearing rules are V (every decision below), IV (the refusal of AC-F12-6.2) and IX (the canary scan, SC-F12-1). No violation; nothing in Complexity Tracking is a rule bent.

## Project Structure

### Documentation (this feature)

```text
specs/012-credentials/
  github/        snapshot of epic #13 and its sub-issues (pulled, never edited by hand)
  spec.md        the epic's ACs, constitution check, platform notes, backlog, open questions
  plan.md        this file
  data-model.md  credential_ref, credential_status, the posting identity, events
  tasks.md       tasks mapped to the existing sub-issues, with the proposed new slices
```

### Source code

```text
packages/contracts/src/source-connector.ts       IdentityDto.scopes and tokenExpiresAt, optional (4.1.0)       [T001]
server/src/sections/credentials/                 tier 1
  domain/   kinds.ts (the kind registry and per-kind locator rules), locator.ts (token-shaped values refused),
            resolve.ts (the scope chain: repo, project or organisation, source), perms.ts, expiry.ts, posting.ts (holder rule)
  adapters/ file.ts, keychain.ts (security, secret-tool), cli-login.ts (gh, az), ssh.ts (key, agent), github-app.ts (JWT),
            run-tool.ts (the one place a child process starts), git-access.ts (env and arguments), git-probe.ts, memory-credential-store.ts
  app/      service.ts (tokenSource, gitAccess, status, test-record, postingIdentity), warnings.ts
  api/      routes: list, create, remove, status, posting identity
  test/     unit (domain), adapters over temp files and fake tools, no-secret scan
server/src/sections/sync/app/sources.ts          the Test use case (identity + scopes through the connector, then the git probe)  [T016]
server/src/sections/storage/                     migration 12, sqlite-credential-store.ts, no-secret.ts (better-sqlite3 stays in storage)  [T003]
packages/contracts/src/credential-store.ts       the store port, contract 1.0.0                                  [T003]
server/test/                                     cross-section: credentials over both mocks, the canary scan (SC-F12-1)
web/src/sections/credentials/                    CredentialsPanel, AddCredential, CredentialRow, Overrides, stories, tests
e2e/credentials/                                 Playwright, tagged with AC ids, three viewports
mocks/github  mocks/ado                          scopes and expiry headers, the App installation-token route, a Bearer-only API route
```

`sections.json` declares `credentials` with `dependsOn: ["storage"]`. The web half needs `ui` (the same one-word change F01 made for `sync`), recorded in `sections.json` and the section table of `docs/architecture.md` in T017, with `npm run gen:depcruise`.

## Design decisions

### D1. A credential is a reference; a locator is not a secret

`credential_ref.kind` is one of `file`, `keychain`, `cli-login`, `ssh-key`, `ssh-agent`, `api-token`, `github-app`. Each kind registers a `CredentialKind` (ADR-0013 style, in-process): how to validate its locator, how to read the secret, what it can be used for (`api`, `git`) and which platform it fits. Locator rules: `file` and `ssh-key` an absolute path (or `~/` expanded once at creation), `keychain` a service and account name, `cli-login` `gh` or `az` with an optional host, `ssh-agent` nothing (the agent socket comes from the environment), `api-token` the id of an `api` reference in the same scope, `github-app` an app id, an installation id and a key file path. **A locator that matches any `TOKEN_PATTERNS` entry, contains a private key block, or is longer than 1,024 characters is refused with "That looks like a secret. Name where it is kept instead", and the refused value is never echoed in the response, the log or the Activity entry.** The same check runs on the server for every route and in the form, so AC-F12-1.2 is a property of the API and not only of the page.

### D2. Read at use, held for one call

`tokenSource(ref)` returns the contract's `TokenSource`; its `getToken()` resolves the reference now (read the file, ask the keychain, run the CLI) and returns `{ reveal(), expiresAt? }` over a `Secret`. Nothing is cached between calls, so a replaced PAT file is used by the next poll without any invalidation (the epic's edge case). The one exception is the GitHub App's installation token: it is short-lived by design and costs a request to mint, so it is kept in memory until a minute before its expiry, never written anywhere, and dropped when the reference changes. A `getToken()` that cannot resolve throws a typed `CredentialUnavailable` (reason: `missing`, `unreadable`, `empty`, `keychain-denied`, `cli-not-logged-in`) with the reference's name and never its value; sync turns it into the job's `credential` wait.

### D3. One place starts a process

`run-tool.ts` is the only code that spawns anything. It takes an executable name from a fixed set (`gh`, `az`, `security`, `secret-tool`, `ssh-add`, `git`, `ssh`), a fixed argument list built from validated parts, an allowlisted environment (`PATH`, `HOME`, `SSH_AUTH_SOCK`, the proxy and CA variables the network settings name, and for one call the variable that carries a token), no shell, a timeout, and an output cap. Output is returned to the caller as bytes for the secret's reader or scrubbed (`redactString`) before it can reach a log or an error. A test greps the section for `child_process` and fails on any import outside this file. The CLI logins read the token the tool already holds: `gh auth token --hostname <host>`, `az account get-access-token --resource 499b84ac-1321-427f-aa17-267ca6975798 --query accessToken -o tsv`. The app never runs `gh auth login` or `az login`.

### D4. Keychain by the platform's tool

macOS: `security find-generic-password -s <service> -a <account> -w`. Linux: `secret-tool lookup service <service> account <account>`. Both sit behind `KeychainPort`; tests use a fake that records which item was asked for. The OS shows its own prompt the first time (that is the "OS prompt" of AC-F12-1.2); the app never writes to a keychain. The UI shows the exact command the user can run to create the item (with a placeholder where the token goes), as text to copy, never run by the app.

### D5. Scope resolution

A credential applies to a scope key (`gh:github.com`, `gh:github.com/contoso`, `gh:github.com/contoso/api`, `ado:dev.azure.com/contoso/Payments`, and so on, the keys F01 already uses). `resolve(chain, purpose)` takes the list of keys from the repo up to the source and returns the first reference found, so it does not import `settings`: the caller (sync, the panel) builds the chain from `scope_node`. A scope with no row inherits; a row at a deeper scope never changes a shallower one (AC-F12-3.1). The overview lists each scope that has its own row and, for each source, the effective API and git access with where it came from.

### D6. Test is split across the tiers

`credentials` (tier 1) cannot call a connector (tier 2). Test is therefore a use case in `sync`'s sources service, which already validates a source with `getIdentity` and one `discover`: it resolves the credential, asks the connector for the identity and scopes (and the token's expiry where the platform reports it), runs the git probe the `credentials` section provides against one repository of the source, and records the outcome with `credentials.recordStatus`. The result is a list of named checks (`identity`, `scopes`, `expiry`, `git`), each ok or failed with one phrase and what to do. Failures map to words: expired or rejected token ("The token was rejected. Renew it and Test again"), SSO ("Authorise this token for <org>", F01 T032's message), a repository it cannot read (named), the platform unreachable. The panel's Test button and the add flow's "Test and add" call the same route.

### D7. Git access

Three builders, each returning `{ env, args }` for one `git` call and never reading the user's own git or ssh configuration: `GIT_CONFIG_GLOBAL` is the null device, `GIT_CONFIG_NOSYSTEM=1`, and ssh is given `-F` with the null device, so a `url.*.insteadOf`, an `http.extraHeader` or an ssh `Host` block cannot redirect or alter an authenticated call (#607). What is kept is environment, not configuration: the proxy variables and `SSH_AUTH_SOCK`. What is lost: `http.proxy` and an ssh `ProxyCommand` or `IdentityAgent` set only in a config file; a host that needs one waits for a setting that names it. `GIT_CONFIG_GLOBAL` needs git 2.32 or later.

- **ssh-key**: `GIT_SSH_COMMAND='ssh -i <path> -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=accept-new'`. If the key file is encrypted (its header says so) and the agent does not hold it, the result says "This key has a passphrase. Add it to ssh-agent with ssh-add" and nothing prompts (`BatchMode`).
- **ssh-agent**: `SSH_AUTH_SOCK` from the environment, `IdentitiesOnly=no`; Test also runs `ssh-add -l` to say whether the agent has any key.
- **api-token** (HTTPS with the API credential): `GIT_ASKPASS` points at a small checked-in helper that prints the value of a one-call environment variable; `GIT_TERMINAL_PROMPT=0`. The username is `x-access-token` on GitHub and any non-empty name on Azure DevOps, with the token as the password; the token is in the child's environment only, never in the URL or the arguments (so `ps` and the logs cannot show it).

The probe is `git ls-remote --heads <url>` against one repository the source discovered (the first it can see), with a 20 s timeout and the same proxy and CA settings as the connectors. A worktree's fetch (F09) uses the same builders.

### D8. Status, expiry and warnings

`credential_status` holds what the last Test and the last use said. Three warnings come from pure functions with a clock:

- **Permissions** (AC-F12-4.1): for `file`, `ssh-key` and the App's key file, `stat` the file at load and at each Test; any bit in `0o077` is a warning naming the mode (`0644`) and the fix (`chmod 600 <name>`, shown with the file name only). Not applicable where the OS has no such bits.
- **Expiry** (AC-F12-4.2): the connector reports it where the platform says (GitHub's `github-authentication-token-expiration` header) through the additive `IdentityDto.tokenExpiresAt`, or the user records a date on the reference (Azure DevOps says nothing to a PAT). Within 14 days is a warning on the source; it is a **Critical system item** when the source has open PRs in the cache. The "depends on it" count comes from sync, injected where the API is composed, so `credentials` imports nothing above it. The system item is data (`expiringCredentials(now)` through `index.ts`); Focus and the system-item list (F03, F18) render it.
- **Unavailable**: a reference that cannot be read is a state, not a thrown error on every poll: the source shows "credential unavailable (the file is missing)" and the job waits.

Each change that a user can see appends `credential.status.changed` and, once per credential per day, an Activity `credentials` entry (`expiring`, `failed`, `unavailable`). Evaluation runs when the service starts, after each Test and each sync cycle that used the credential, and when the overview is read.

### D9. Posting as yourself (US6)

`holder` is chosen by the user when a credential is added (a question with a plain default of `personal` for a user's own PAT file, `shared` for anything they say others use). `postingIdentity(scopeKey)` is a pure function over the effective `api` reference, its `holder`, and the identity recorded for the source: `{ ok, account }` or `{ ok: false, reason }`. `actions` (M2, F05) must call it before any comment, vote, merge or reassign and refuse with "Add your personal credential to post here" when it is not ok, offering the add flow; F12 ships the function, the message constant, and a test that no code path in `actions` posts without calling it once `actions` has such a path (F05's PR holds that proof, as F18 does for the review). "Me" is the identity of the `personal` credential's account, recorded per source in `source_identity` by sync and read by `directory`; a scope that syncs through a `service` credential records that account as `kind = 'service'` and never as "me" (F01 plan D6). AC-F12-6.3 is the same function feeding the confirmation dialog's "Posting as <login> on <source>" line; the dialog is F05's.

### D10. The GitHub App

`github-app` is the last method built (see the open question). The locator names an app id, an installation id and a private key file. The adapter signs an RS256 JWT with `node:crypto` (iat now minus 60 s, exp now plus 9 minutes, issuer the app id), exchanges it at `POST /app/installations/<id>/access_tokens` for an installation token (an hour), and serves that as the `TokenSource`. The mock GitHub gains the route and a rule that only a JWT it can verify gets a token. The key file gets the same permission check as any other file. An App has no personal account, so its `holder` is `service` and the posting rule refuses it (the epic's point: an App's posts would not be the user's).

### D11. The panel

The Credentials panel is the epic's walkthrough: an overview table that becomes cards on a phone, a row per source and per override showing API access, git access, status chip (`ok`, `expiring`, `warning`, `unavailable`, `rejected`), expiry and the actions Test, Edit and Renew. **No input accepts a secret**: the add form has a kind picker, then the kind's locator field (a path with live checks for exists, readable and mode; an item name; a CLI name), the holder question, an optional "expires on" date, and "Test and add". The F01 add-source form's free-text credential field is replaced by a picker over these references (T017 changes `SourcesPanel` with the sync owner's agreement; the form keeps its "never paste a token here" hint). Renew (#133) opens the row in place, highlights its scope and shows the reference (the file path or the keychain item) with the platform's page for creating a new token; it then runs Test. Browse for files: a path field with live checks is built (decided at the gate review); a directory picker comes later. Overrides (US3, M4) appear in the same overview under the scope tree F11's #33 builds.

### D12. Proof without a secret in the way

A **canary** test seeds a recognisable fake token (token-shaped, so the scanner knows it) into each kind of credential (a PAT file, a fake keychain, a fake CLI, the App's key file), then runs add, Test, a sync cycle, an export and every credentials API route, and scans the database file bytes, every log line, the export and each API response for the canary and for any `TOKEN_PATTERNS` match. It fails if it finds one. A second assertion proves the canary does reach the mock (the request log's auth kind is `bearer` or `basic`), so the scan cannot pass by never using the token. `check:secrets` keeps scanning fixtures and the repo.

## Phases and order

```text
prereqs (built): #26 store, #144 mocks, #152 gate, #31 settings registry, F01's connectors and sync
Phase 2  Foundational   T001-T005   contract 4.1.0, scaffold and locator rules, schema, run-tool, mock additions
Phase 3  US1 references T006-T015   file, keychain, CLI login, git access, git probe, GitHub App, service and API, SourceCredentials, mounting, the canary scan  (needs Phase 2)
Phase 4  US2 Test       T016-T018   Test in sync's sources service, the panel, failure words                                                                      (needs T010, T013)
Phase 5  US4 warnings   T019-T022   permissions, expiry and the Critical item, Activity and events, Renew                                                  (needs T016)
Phase 6  US6 posting    T023-T025   holder and recorded account, posting identity and refusal, the data for the dialog                                       (needs T016)
Phase 7  US3 overrides  T026-T028   resolution in sync, the overrides UI, per-scope Test (M4)                                                                (needs T017, F11 #33)
Phase 8  Polish         T029-T032   ac-proof.json, visuals, docs, converge
```

Smallest useful release inside F12 (the M1 spine, which is what unblocks F01): T001 to T005, T006, T008, T012, T013 and T014 give a PAT file and a `gh` login to a running sync with no panel yet; T015 proves no secret leaks; T007, T009 to T011 and the panel (T017) follow. T014 is the task F01's T036 and T042 wait for.

## Proof for every AC

`ac-proof.json` is added by T029, when the tests exist (`check:ac` fails a declaration that points at nothing). Planned proofs:

| AC | Proof | Where |
|---|---|---|
| 1.1 | integration (each method makes one authenticated call to the mock GitHub and the mock Azure DevOps, and git access works for each of the three git methods; the App against the mock's installation-token route) | `server/test/credentials-methods.test.ts`; `credentials/test/adapters/*.test.ts` |
| 1.2 | unit (a token-shaped locator is refused by every route and never echoed) and e2e (the add form has no secret field: every input's purpose is a path, a name or a date; a token typed into one is refused) | `credentials/test/locator.test.ts`; `e2e/credentials/add.spec.ts` |
| 1.3 | integration (the canary scan of D12) and `check:secrets` | `server/test/credentials-no-secret.test.ts`; `npm run check:secrets` |
| 2.1 | integration (Test on each mock scenario: good, expired, SSO required, no access) and e2e (the result shown at three widths) | `server/test/credentials-test.test.ts`; `e2e/credentials/test.spec.ts` |
| 3.1 | integration (the mock's request log shows each repo's calls used its own credential, and a sibling repo used the project's) and e2e (the overview) | `server/test/credentials-overrides.test.ts`; `e2e/credentials/overrides.spec.ts` |
| 4.1 | unit (modes 0600, 0640, 0644) and e2e (the warning on the source) | `credentials/test/perms.test.ts`; `e2e/credentials/warnings.spec.ts` |
| 4.2 | unit (a fixed clock: 15, 14 and 1 day, none) and e2e (the warning, and the Critical item when the source has open PRs) | `credentials/test/expiry.test.ts`; `e2e/credentials/warnings.spec.ts` |
| 6.1 | integration (the recorded account is the personal credential's, a service-account scope does not change it, mentions use it) | `server/test/credentials-identity.test.ts` |
| 6.2 | unit (the posting rule for each holder and each failure) and integration (the refusal message and the offer to add), with F05's PR proving `actions` calls it | `credentials/test/posting.test.ts`; F05 |
| 6.3 | the data (`postingIdentity` names the account) is proved here; the dialog and its proof are F05's | `credentials/test/posting.test.ts`; F05 |
| SC-F12-1 | integration (D12) | `server/test/credentials-no-secret.test.ts` |

## Risks

| Risk | Mitigation |
|---|---|
| A secret reaches a log through an error message or a child process's output | `run-tool` scrubs; typed errors carry names, not values; the canary scan; a lint rule bans `console` and the section's logger redacts (ADR-0017) |
| Keychain tools differ by OS and by distribution (`secret-tool` is not installed everywhere) | `KeychainPort` with two adapters and a plain "not available here" result that names the missing tool; the fake keychain proves the contract |
| A user marks a service account `personal` | the hint from `platform_account.kind`, a confirmation question at setup, and the recorded account shown beside every confirmation dialog (AC-F12-6.3) |
| Test and the panel drift (two code paths) | one route, one use case; the add flow calls Test |
| SSH is hard to prove without a server | a fake `ssh` program that checks its arguments and key path and then serves a local bare repository through `git-upload-pack`; the real `git ls-remote` runs against it. Real SSH is proved in the opt-in live pass |
| The scope of the epic is wide for one section (seven kinds, two UIs, US6) | [tasks.md](tasks.md) splits it into PR-sized tasks, and the M1 spine is a small subset |
| Edits to the F01 add-source form collide with F01's owner | T017 names the change and is made with the sync owner's agreement in the same PR cycle |

## Complexity Tracking

| Item | Why | Simpler alternative rejected because |
|---|---|---|
| `CredentialKind` registry (D1) | seven kinds with different readers behind one port; a later keychain or secret store is one adapter | a `switch` in one file puts every reader's failure modes in one place and one test |
| One spawn point (D3) | the only way to prove no shell, no secret in arguments and a scrubbed output | every adapter spawning its own process repeats the rules and one forgets |
| Test in `sync` (D6) | respects the tiers without a back-edge | importing connectors into `credentials` breaks the dependency rule |
| The canary scan (D12) | the only proof SC-F12-1 holds: scanning proves nothing if the token never flowed | scanning fixtures only proves what we remembered to write |
| The App's token kept in memory (D2, D10) | minting one costs a request and the platform expects reuse until expiry | reading nothing across calls would mint one per request and trip the rate limit |
