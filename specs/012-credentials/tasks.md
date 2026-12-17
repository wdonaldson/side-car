---
description: "Tasks for F12 Credentials"
---

# Tasks: F12 Credentials

**Input**: [spec.md](spec.md), [plan.md](plan.md), [data-model.md](data-model.md)

**Epic**: [#13](https://github.com/wdonaldson/side-car/issues/13). **Synced 2026-12-17** by `/speckit-github-sync`: every task ends with its issue. New sub-issues are #509 to #531, #533 to #537 (the number #532 belongs to other work); #29 (T014, the wiring F01 waits for), #30 (T017), #75 (T026) and #133 (T022) are reused. A task is done when the PR that says `Closes #N` merges. T011 (the GitHub App) also carries `needs-decision`: it does not start until the owner confirms the App is in v0.1.

**Tests**: required. Pure logic is written test-first by section; every AC gets a tagged proof `@AC-F12-x.y` (Playwright against the mocks by default; `unit`, `integration` or `check` as declared in `ac-proof.json`, added by T029). Do not tag a test with an AC until the spec is merged (it is, with this PR).

**Prerequisites outside this feature** (tracked elsewhere, built unless noted): the store and migration runner (#26), the settings registry (#31), the mock platforms (#144) and their request log, the connectors and sync (F01), the `credential` job wait, the logger and `Secret`. F11's scoped-overrides UI (#33) is needed by T027 only. F05 `actions` does not exist yet: T024 and T025 ship the rule and the data, and F05's PR proves it is called.

## Format: `[ID] [P?] [Story] Description (issue)`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1 references, US2 Test, US3 overrides, US4 warnings, US6 posting as yourself

---

## Phase 2: Foundational (blocks every story)

- [x] T001 [US2] Contract 4.1.0, additive: optional `IdentityDto.scopes` (names only) and `IdentityDto.tokenExpiresAt` in `packages/contracts/src/source-connector.ts`; the GitHub connector fills them from `x-oauth-scopes` and `github-authentication-token-expiration` in `server/src/sections/connectors/adapters/github`; Azure DevOps leaves them empty; the kit gains a check that a connector never returns a credential in the identity. Test first on the mock's responses. (#509)
- [x] T002 [US1] `credentials` section scaffold in `server/src/sections/credentials/`: the `CredentialKind` registry and per-kind locator rules (`domain/kinds.ts`, `domain/locator.ts`: a value matching `TOKEN_PATTERNS`, a private key block or over 1,024 characters is refused and never echoed), the scope chain (`domain/resolve.ts`), the `credential_ref.locator` rule of [data-model.md](data-model.md), the `prdash:credentials` logger and `index.ts` exports. Test first, including a table of token-shaped strings that must be refused. (#510)
- [x] T003 [US1] Credentials schema in `server/src/sections/storage/migrations/`: `credential_ref` and `credential_status` as in [data-model.md](data-model.md), with the constrained fields `credential_ref.kind`, `credential_ref.purpose`, `credential_ref.holder`, `credential_status.last_result`, `credential_status.perms_warning` and `credential_status.git_result` as CHECK constraints and the unique key (`owner_id`, `scope_ref`, `purpose`), the store port as the `credential-store` contract 1.0.0 in `packages/contracts/src/credential-store.ts` (so the SQLite adapter in `storage` can implement it, ADR-0010, as for the directory), the SQLite adapter in `server/src/sections/storage/adapters/sqlite-credential-store.ts` registered in the unit of work, the secret-shape guard in `server/src/sections/storage/adapters/no-secret.ts`, and the in-memory adapter in `server/src/sections/credentials/adapters/memory-credential-store.ts`; round-trip and uniqueness tests; a test over both adapters that a token-shaped value in any text column is refused, and migration 12 tests that the CHECK lists match the section's kinds, purposes and holders. (#511)
- [ ] T004 [P] [US1] `server/src/sections/credentials/adapters/run-tool.ts`: the one place a child process starts: a fixed executable set, fixed argument lists, allowlisted environment, no shell, timeout, output cap, and scrubbed output; a test fails when `child_process` is imported anywhere else in the section. Test first with a fake tool. (#512)
- [ ] T005 [P] [US1] Mocks: scopes and token expiry headers on `mocks/github` (`x-oauth-scopes`, `github-authentication-token-expiration`), a scenario with an expiring token, a Bearer-only route and the auth kind in the request log for Bearer, token and Basic on both `mocks/github` and `mocks/ado`, with tests. (#513)

## Phase 3: US1 Point at what I already have

<<<<<<< HEAD
- [x] T006 [US1] The `file` kind in `server/src/sections/credentials/adapters/file.ts`: a PAT file read at each call into a `Secret` (trimmed, one line), the typed `CredentialUnavailable` for missing, unreadable and empty, a replaced file used by the next call. Test first with temporary files. (AC-F12-1.1, #514)
- [ ] T007 [P] [US1] `KeychainPort` and its adapters in `server/src/sections/credentials/adapters/keychain.ts` (`security` on macOS, `secret-tool` on Linux through `run-tool`), a fake keychain for tests, and the text the UI shows for creating the item (never run by the app); an unavailable tool says which one is missing. (AC-F12-1.1, AC-F12-1.2, #515)
- [ ] T008 [P] [US1] The `cli-login` kind in `server/src/sections/credentials/adapters/cli-login.ts`: `gh auth token --hostname <host>` and `az account get-access-token` for the Azure DevOps resource, through `run-tool` with fake `gh` and `az` programs; "not logged in" says which command to run and the app never runs a login. (AC-F12-1.1, #516)
- [ ] T009 [P] [US1] Git access builders in `server/src/sections/credentials/adapters/git-access.ts`: `ssh-key` (`GIT_SSH_COMMAND`, `IdentitiesOnly`, `BatchMode`, an encrypted key says to use ssh-agent), `ssh-agent` (`SSH_AUTH_SOCK`, `ssh-add -l`) and `api-token` (`GIT_ASKPASS` helper in `server/src/sections/credentials/adapters/askpass/`, the token only in the child's environment, never in a URL or argument). Test first on the env and argument lists. (AC-F12-1.1, #517)
- [ ] T010 [US1] The git probe in `server/src/sections/credentials/adapters/git-probe.ts` (`git ls-remote --heads` with a timeout and the proxy and CA settings) and its proofs: a real `git` against the mock GitHub's smart-HTTP endpoint with a PAT, and a fake `ssh` program that checks its arguments and key path and serves a local bare repository for the ssh-key and ssh-agent cases, in `server/test/credentials-git.test.ts`. (AC-F12-1.1, #518)
- [ ] T011 [US1] The `github-app` kind in `server/src/sections/credentials/adapters/github-app.ts`: an RS256 JWT with `node:crypto`, the installation-token exchange, the token kept in memory until a minute before expiry and dropped when the reference changes; `mocks/github` gains `POST /app/installations/<id>/access_tokens`, which only a verifiable JWT can use. Sequenced last in the phase so the owner can cut it (spec open question 2). (AC-F12-1.1, #519)
- [ ] T012 [US1] The credentials service and API: `server/src/sections/credentials/app/service.ts` (`tokenSource`, `gitAccess`, `status`, `recordStatus`) and `server/src/sections/credentials/api/` routes to list, create, delete and read status, with typed request and response schemas in `packages/shared/src/api.ts`; every route refuses a token-shaped locator without echoing it and never returns a secret. Test first; the route tests include the refusal. (AC-F12-1.2, #520)
- [ ] T013 [US1] The `SourceCredentials` implementation in `server/src/sections/credentials/app/source-credentials.ts` (what `server/src/sections/sync/app/sources.ts` asks for: the token source for a source and optional reference id, resolved up the scope chain) and the `CredentialUnavailable` to `JobWaitError` mapping used by the sync handlers. (AC-F12-1.1, #521)
- [ ] T014 [US1] Mount it: `server/src/bin/` mounts the credentials routes and passes the implementation to the sources routes, and `server/src/bin/worker.ts` through `server/src/worker-handlers.ts` replaces `noCredentials`, so a configured PAT file or `gh` login reaches the running sync. Closes the wiring half of F01's T036 (#306) and T042 (#380); say in the PR which lines they now need. An e2e check adds a source through the mock and syncs it. (AC-F12-1.1, #29)
- [ ] T015 [US1] The canary scan in `server/test/credentials-no-secret.test.ts` and `e2e/credentials/no-secret.spec.ts`: a recognisable fake token seeded into each kind, then add, Test, a sync cycle, an export and every credentials route, and the database file bytes, every log line, the export and each response scanned for it and for any `TOKEN_PATTERNS` match; a second assertion that the mock's request log saw the token (auth kind `bearer` or `basic`), so the scan cannot pass by never using it. (AC-F12-1.3, SC-F12-1, #522)

=======
- [ ] T006 [US1] The `file` kind in `server/src/sections/credentials/adapters/file.ts`: a PAT file read at each call into a `Secret` (trimmed, one line), the typed `CredentialUnavailable` for missing, unreadable and empty, a replaced file used by the next call. Test first with temporary files. (AC-F12-1.1) (#514)
- [ ] T007 [P] [US1] `KeychainPort` and its adapters in `server/src/sections/credentials/adapters/keychain.ts` (`security` on macOS, `secret-tool` on Linux through `run-tool`), a fake keychain for tests, and the text the UI shows for creating the item (never run by the app); an unavailable tool says which one is missing. (AC-F12-1.1, AC-F12-1.2) (#515)
- [ ] T008 [P] [US1] The `cli-login` kind in `server/src/sections/credentials/adapters/cli-login.ts`: `gh auth token --hostname <host>` and `az account get-access-token` for the Azure DevOps resource, through `run-tool` with fake `gh` and `az` programs; "not logged in" says which command to run and the app never runs a login. (AC-F12-1.1) (#516)
- [ ] T009 [P] [US1] Git access builders in `server/src/sections/credentials/adapters/git-access.ts`: `ssh-key` (`GIT_SSH_COMMAND`, `IdentitiesOnly`, `BatchMode`, an encrypted key says to use ssh-agent), `ssh-agent` (`SSH_AUTH_SOCK`, `ssh-add -l`) and `api-token` (`GIT_ASKPASS` helper in `server/src/sections/credentials/adapters/askpass/`, the token only in the child's environment, never in a URL or argument). Test first on the env and argument lists. (AC-F12-1.1) (#517)
- [ ] T010 [US1] The git probe in `server/src/sections/credentials/adapters/git-probe.ts` (`git ls-remote --heads` with a timeout and the proxy and CA settings) and its proofs: a real `git` against the mock GitHub's smart-HTTP endpoint with a PAT, and a fake `ssh` program that checks its arguments and key path and serves a local bare repository for the ssh-key and ssh-agent cases, in `server/test/credentials-git.test.ts`. (AC-F12-1.1) (#518)
- [ ] T011 [US1] The `github-app` kind in `server/src/sections/credentials/adapters/github-app.ts`: an RS256 JWT with `node:crypto`, the installation-token exchange, the token kept in memory until a minute before expiry and dropped when the reference changes; `mocks/github` gains `POST /app/installations/<id>/access_tokens`, which only a verifiable JWT can use. Sequenced last in the phase so the owner can cut it (spec open question 2). (AC-F12-1.1) (#519)
- [ ] T012 [US1] The credentials service and API: `server/src/sections/credentials/app/service.ts` (`tokenSource`, `gitAccess`, `status`, `recordStatus`) and `server/src/sections/credentials/api/` routes to list, create, delete and read status, with typed request and response schemas in `packages/shared/src/api.ts`; every route refuses a token-shaped locator without echoing it and never returns a secret. Test first; the route tests include the refusal. (AC-F12-1.2) (#520)
- [ ] T013 [US1] The `SourceCredentials` implementation in `server/src/sections/credentials/app/source-credentials.ts` (what `server/src/sections/sync/app/sources.ts` asks for: the token source for a source and optional reference id, resolved up the scope chain) and the `CredentialUnavailable` to `JobWaitError` mapping used by the sync handlers. (AC-F12-1.1) (#521)
- [ ] T014 [US1] Mount it: `server/src/bin/` mounts the credentials routes and passes the implementation to the sources routes, and `server/src/bin/worker.ts` through `server/src/worker-handlers.ts` replaces `noCredentials`, so a configured PAT file or `gh` login reaches the running sync. Closes the wiring half of F01's T036 (#306) and T042 (#380); say in the PR which lines they now need. An e2e check adds a source through the mock and syncs it. (AC-F12-1.1) (#29)
- [ ] T015 [US1] The canary scan in `server/test/credentials-no-secret.test.ts` and `e2e/credentials/no-secret.spec.ts`: a recognisable fake token seeded into each kind, then add, Test, a sync cycle, an export and every credentials route, and the database file bytes, every log line, the export and each response scanned for it and for any `TOKEN_PATTERNS` match; a second assertion that the mock's request log saw the token (auth kind `bearer` or `basic`), so the scan cannot pass by never using it. (AC-F12-1.3, SC-F12-1) (#522)
>>>>>>> f12-task-refs
## Phase 4: US2 Test a source

- [ ] T016 [US2] The Test use case in `server/src/sections/sync/app/sources.ts` and its route in `server/src/sections/sync/api`: resolve the credential, ask the connector for identity, scopes and expiry, run the git probe from `credentials` on one repository the source discovered, and return named checks (`identity`, `scopes`, `expiry`, `git`) each ok or failed with one phrase and what to do; record the outcome with `credentials.recordStatus` into `credential_status.last_result`, `credential_status.scopes` and `credential_status.git_result` (data-model.md). Test first over both mocks. (AC-F12-2.1) (#523)
- [ ] T017 [US2] The panel: `web/src/sections/credentials/` (CredentialsPanel overview, AddCredential with a kind picker and a path, name or date field per kind and the holder question, CredentialRow with Test and Edit, stories for every state), registered through the shell's `settingsPanels`; `SourcesPanel` in `web/src/sections/sync/` swaps its free-text credential field for a picker over references (agree the change with the sync owner); `sections.json` gains `ui` for `credentials` with `npm run gen:depcruise` and the `docs/architecture.md` table; `e2e/credentials/add.spec.ts` proves no input accepts a secret and a typed token is refused, at 390, 768 and 1440. (AC-F12-1.2, AC-F12-2.1) (#30)
- [ ] T018 [US2] Failure words in `server/src/sections/sync/app/sources.ts` and `web/src/sections/credentials/`: the mock scenarios `expired-token`, `sso-required`, a repo the token cannot read, and an offline platform each map to one `credential_status.last_result` value (`rejected`, `sso-required`, `no-access`, `unreachable`) and one sentence and an action ("The token was rejected. Renew it and Test again", the SSO organisation, the repository named), shown in the panel and in the add flow; `server/test/credentials-test.test.ts` and `e2e/credentials/test.spec.ts`. (AC-F12-2.1) (#524)
## Phase 5: US4 Warnings before it breaks

- [ ] T019 [US4] Permission warnings: `server/src/sections/credentials/domain/perms.ts` writing `credential_status.perms_warning` (`group-readable` or `world-readable` with the mode, data-model.md; a mode with any `0o077` bit, test first for 0600, 0640, 0644, 0777 and a platform without modes), `adapters` stat at load and at Test, the warning on the source row in `web/src/sections/credentials/` and `e2e/credentials/warnings.spec.ts`. (AC-F12-4.1) (#525)
- [ ] T020 [US4] Expiry: `server/src/sections/credentials/domain/expiry.ts` (14 days, a fixed clock, the platform's date wins over the recorded one), the warning on the source, and `expiringCredentials(now)` exported through `server/src/sections/credentials/index.ts` as the Critical system item when the source has open PRs (the count injected from sync where the API is composed in `server/src/bin/`); `e2e/credentials/warnings.spec.ts`. (AC-F12-4.2) (#526)
- [ ] T021 [P] [US4] Events and Activity: `credential.status.changed` appended when a user-visible status changes, and one Activity `credentials` entry per credential per day for `expiring`, `failed` and `unavailable`, in `server/src/sections/credentials/app/warnings.ts`; the entries carry the name and id, never the locator or a value; a test that the Activity text passes the scan. (AC-F12-4.2) (#527)
- [ ] T022 [US4] Renew (#133): the Critical item and the source's warning open the Credentials panel on the right credential with its reference shown (file path or item name), the platform's token page and a Test that clears the warning; `web/src/sections/credentials/Renew.tsx` and `e2e/credentials/renew.spec.ts` at three widths. (AC-F12-4.2) (#133)
## Phase 6: US6 Posting as yourself

- [ ] T023 [US6] The holder and the recorded account: the holder question and default (`credential_ref.holder`: `personal`, `service` or `shared`, data-model.md) in `server/src/sections/credentials/api/` and the form; a scope that syncs through a `service` or `shared` credential records its account as `kind = 'service'` in sync's `source_identity` and never as "me"; the user's own account per source is the `personal` credential's identity, read by `server/src/sections/directory/app`; `server/test/credentials-identity.test.ts` proves "requested from me" and mentions use the user's account when the project syncs through a service account. Coordinate with the directory owner. (AC-F12-6.1) (#528)
- [ ] T024 [US6] The posting rule in `server/src/sections/credentials/domain/posting.ts`: `postingIdentity(scopeKey)` returns the account or the reason (`shared-credential`, `service-credential`, `identity-unknown`, `no-credential`), the message "Add your personal credential to post here" as one exported constant, and the offer to add one as data the UI renders; test first for each holder and failure. F05's PR proves `actions` calls it before every comment, vote, merge or reassign. (AC-F12-6.2) (#529)
- [ ] T025 [P] [US6] The data for the confirmation dialog in `server/src/sections/credentials/api/` and `packages/shared/src/api.ts`: "Posting as <login> on <source>" from `postingIdentity`, and the Storybook story of the line in `web/src/sections/credentials/`; the dialog itself and its proof are F05's. (AC-F12-6.3) (#530)
## Phase 7: US3 Overrides (M4)

- [ ] T026 [US3] Override resolution in use: sync resolves the credential per repo through the scope chain (repo, project or organisation, source) in `server/src/sections/sync/app/` and `server/src/sections/credentials/domain/resolve.ts`, and `server/test/credentials-overrides.test.ts` proves from the mock's request log that a project override is used for that project's repos only and a repo override for that repo only. (AC-F12-3.1) (#75)
- [ ] T027 [US3] The overrides view in `web/src/sections/credentials/Overrides.tsx` under F11's scope tree (#33): add, edit and remove an override at project and repo, with where each repo's effective credential comes from; `e2e/credentials/overrides.spec.ts` at three widths. Needs F11 #33. (AC-F12-3.1) (#531)
- [ ] T028 [P] [US3] Test per scope: the Test route and the panel's Test button take a scope key and test the effective credential for it; `server/test/credentials-test.test.ts` and `e2e/credentials/overrides.spec.ts`. (AC-F12-3.1) (#533)
## Phase 8: Polish

- [ ] T029 [P] `specs/012-credentials/ac-proof.json` for the proofs that are not tagged tests, once the tests exist (`check:ac` fails a declaration that points at nothing), and the tags `@AC-F12-x.y` on every Playwright proof; the ACs whose proof is F05's (6.2, 6.3) stay declared as pending on F05 if the format allows, otherwise they are listed in the converge note. (#534)
- [ ] T030 [P] Visuals: retake `docs/visuals/F12-credentials/` from the running app on fixture data with `scripts/shoot-visuals.sh` and update `docs/learn/review-queue.html` if the built panel differs; real screenshots, no real names. (#535)
- [ ] T031 [P] Docs: the credentials subsection of `docs/architecture.md` (the reference model, the read-at-use rule, the one spawn point, the Test split across tiers), a short pointer from `skills/prdash-security/SKILL.md`, and the note in ADR-0005 that the pasted-key line is superseded if the owner so decides (spec open question 1). (#536)
- [ ] T032 Converge: `/speckit-converge` against the built feature, and file any gap as a `type:bug` issue under #13. (#537)

---

## Dependencies and order

- **T001 to T005** first: T001 and T005 touch other sections and can go beside T002 to T004; **T003** needs T002 for the types.
- **US1** (T006 to T015): T006 to T011 are separate adapters, parallel after T002 to T004. **T012** needs T003 and at least T006. **T013** needs T012. **T014** needs T013 and is the one F01's real sync is waiting for. **T015** needs T014 and the adapters.
- **US2** (T016 to T018) needs T010 and T013; **T017** also needs the Settings shell, which is built.
- **US4** (T019 to T022) needs T016; T021 can start after T012.
- **US6** (T023 to T025) needs T016; T023 needs the directory section's read of `source_identity` (built).
- **US3** (T026 to T028) is M4: T026 needs T013, T027 needs T017 and F11 #33.
- Smallest useful release (the M1 spine, which unblocks F01): T001 to T005, T006, T008, T012, T013, T014, then T015. A PAT file and a `gh` login reach a running sync with no panel yet; T017 adds the panel, T007 and T009 to T011 the other methods.
- Order for one agent: T002 to T005, T001, T006, T012, T013, T014, T008, T007, T009, T010, T015, T016, T017, T018, T019, T020, T021, T022, T023, T024, T025, T011, T029 to T032, then T026 to T028 when M4 opens.

## Issues

| Issue | Role | Tasks |
|---|---|---|
| #509 to #513 | foundation | T001 to T005 |
| #514 to #521 | the reference kinds, the service and API (T011 is #519, held for the owner) | T006 to T013 |
| #29 | credential references (existing, M1): the mounting F01's T036 and T042 wait for | T014 |
| #522 | canary scan | T015 |
| #523 | Test in sync's sources service | T016 |
| #30 | Settings → Credentials (existing, M1) | T017 |
| #524 | failure words | T018 |
| #525 to #527 | permission and expiry warnings, events | T019 to T021 |
| #133 | Renew PAT (existing, M1) | T022 |
| #528 to #530 | posting as yourself | T023 to T025 |
| #75 | overrides per project and repo (existing, M4) | T026 |
| #531, #533 | overrides view, Test per scope (M4) | T027, T028 |
| #534 to #537 | proofs, visuals, docs, converge | T029 to T032 |

F01's T036 (#306) and T042 (#380) stay with F01 and close with T014's wiring (#29).
