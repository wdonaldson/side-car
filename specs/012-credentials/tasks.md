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

- [x] T004 [P] [US1] `server/src/sections/credentials/adapters/run-tool.ts`: the one place a child process starts: a fixed executable set, fixed argument lists, allowlisted environment, no shell, timeout, output cap, and scrubbed output; a test fails when `child_process` is imported anywhere else in the section, and `scripts/gen-depcruise.ts` (the `processes-only-in-workspace-and-engines` rule) allows this one file, with `.dependency-cruiser.cjs` regenerated. Test first with a fake tool. (#512)

- [x] T005 [P] [US1] Mocks: scopes and token expiry headers on `mocks/github` (`x-oauth-scopes`, `github-authentication-token-expiration`), a scenario with an expiring token (`token-expiring`), Bearer-only tokens on `mocks/ado` (a command-line login's token is accepted only as Bearer, a PAT only as Basic) and tests that the request log already records the auth kind (Bearer, token, Basic) on both mocks. (#513)

## Phase 3: US1 Point at what I already have

- [x] T006 [US1] The `file` kind in `server/src/sections/credentials/adapters/file.ts`: a PAT file read at each call into a `Secret` (trimmed, one line), the typed `CredentialUnavailable` for missing, unreadable and empty, a replaced file used by the next call. Test first with temporary files. (AC-F12-1.1) (#514)

- [x] T007 [P] [US1] `KeychainPort` and its adapters in `server/src/sections/credentials/adapters/keychain.ts` (`security` on macOS, `secret-tool` on Linux through `run-tool`), a fake keychain for tests, and the text the UI shows for creating the item (never run by the app); an unavailable tool says which one is missing. (AC-F12-1.1, AC-F12-1.2) (#515)

- [x] T008 [P] [US1] The `cli-login` kind in `server/src/sections/credentials/adapters/cli-login.ts`: `gh auth token --hostname <host>` and `az account get-access-token --query "[accessToken, expires_on]"` for the Azure DevOps resource (the token and when it expires), through `run-tool` with fake `gh` and `az` programs; "not logged in" says which command to run and the app never runs a login. (AC-F12-1.1) (#516)

- [x] T009 [P] [US1] Git access builders in `server/src/sections/credentials/adapters/git-access.ts`: `ssh-key` (`GIT_SSH_COMMAND`, `IdentitiesOnly`, `BatchMode`, an encrypted key says to use ssh-agent), `ssh-agent` (`SSH_AUTH_SOCK`, `ssh-add -l`) and `api-token` (`GIT_ASKPASS` helper in `server/src/sections/credentials/adapters/askpass/`, written out from a constant so it exists in a built server, the token only in the child's environment, never in a URL or argument). Test first on the env and argument lists. (AC-F12-1.1) (#517)

- [x] T010 [US1] The git probe in `server/src/sections/credentials/adapters/git-probe.ts` (`git ls-remote --heads` with a timeout and the proxy and CA settings) and its proofs: a real `git` against the mock GitHub's smart-HTTP endpoint with a PAT, and a fake `ssh` program that checks its arguments and key path and serves a local bare repository for the ssh-key and ssh-agent cases, in `server/test/credentials-git.test.ts`. (AC-F12-1.1) (#518)

- [ ] T011 [US1] **DEFERRED (owner, 2026-12-17: the GitHub App is not in v0.1; do not start).** The `github-app` kind in `server/src/sections/credentials/adapters/github-app.ts`: an RS256 JWT with `node:crypto`, the installation-token exchange, the token kept in memory until a minute before expiry and dropped when the reference changes; `mocks/github` gains `POST /app/installations/<id>/access_tokens`, which only a verifiable JWT can use. Sequenced last in the phase so the owner can cut it (spec open question 2). (AC-F12-1.1) (#519)

- [x] T012 [US1] The credentials service and API: `server/src/sections/credentials/app/service.ts` (`tokenSource`, `gitAccess`, `status`, `recordStatus`) and `server/src/sections/credentials/api/` routes to list, create, delete and read status, with typed request and response schemas in `packages/shared/src/api.ts`; every route refuses a token-shaped locator without echoing it and never returns a secret. Test first; the route tests include the refusal. (AC-F12-1.2) (#520)

- [x] T013 [US1] The `SourceCredentials` implementation in `server/src/sections/credentials/app/source-credentials.ts` (what `server/src/sections/sync/app/sources.ts` asks for: the token source for a source and optional reference id, resolved up the scope chain) and the `CredentialUnavailable` to `JobWaitError` mapping used by the sync handlers. (AC-F12-1.1) (#521)

- [x] T014 [US1] Mount it: `server/src/bin/` mounts the credentials routes and passes the implementation to the sources routes, and `server/src/bin/worker.ts` through `server/src/worker-handlers.ts` replaces `noCredentials`, so a configured PAT file or `gh` login reaches the running sync. Closes the wiring half of F01's T036 (#306) and T042 (#380); say in the PR which lines they now need. An e2e check adds a source through the mock and syncs it. (AC-F12-1.1) (#29)

- [x] T015 [US1] The canary scan in `server/test/credentials-no-secret.test.ts` and `e2e/credentials/no-secret.spec.ts`: a recognisable fake token seeded into each kind, then add, Test, a sync cycle, an export and every credentials route, and the database file bytes, every log line, the export and each response scanned for it and for any `TOKEN_PATTERNS` match; a second assertion that the mock's request log saw the token (auth kind `bearer` or `basic`), so the scan cannot pass by never using it. (AC-F12-1.3, SC-F12-1) **Progress (server half done in `server/test/credentials-no-secret.test.ts`):** the canary is mock-shaped (`mock-canary-...`, which the mocks accept, so it can authenticate; they refuse every real token shape), and a real-shaped token is the one pasted into the form; it covers a token file, a keychain item and a `gh` login on GitHub and a token file on Azure DevOps. Test (T016) is called through `POST /sources/test` in the same test. `e2e/credentials/no-secret.spec.ts` (the page half) is added with the panel (T017). The export is the diagnostics bundle (`server/src/diag.ts`, `prdash diag`): after the run it is built from the data folder, and its files and archive are scanned like the rest. Kinds covered: a token file, a keychain item and a `gh` login on GitHub, and a token file and a keychain item on Azure DevOps; `env` is out of v0.1 (spec.md), the GitHub App is T011, and the git kinds keep a key rather than a token. (#522)
## Phase 4: US2 Test a source

- [x] T016 [US2] The Test use case in `server/src/sections/sync/app/sources.ts` and its route in `server/src/sections/sync/api`: resolve the credential, ask the connector for identity, scopes and expiry, run the git probe from `credentials` on one repository the source discovered, and return named checks (`identity`, `scopes`, `expiry`, `git`) each ok or failed with one phrase and what to do; record the outcome with `credentials.recordStatus` into `credential_status.last_result`, `credential_status.scopes` and `credential_status.git_result` (data-model.md). Test first over both mocks. (AC-F12-2.1) (#523)

- [x] T017 [US2] The panel: `web/src/sections/credentials/` (CredentialsPanel overview, AddCredential with a kind picker and a path, name or date field per kind and the holder question, CredentialRow with Test and Edit, stories for every state), registered through the shell's `settingsPanels`; `SourcesPanel` in `web/src/sections/sync/` swaps its free-text credential field for a picker over references (agree the change with the sync owner); the development server (`server/src/bin/dev-sources.ts`, `dev.ts`) mounts the credential routes on its in-memory database so the panel and its e2e run against a service; Test marks a git check that was not run as skipped (`server/src/sections/sync`), so the panel says "not tested"; `sections.json` gains `ui` for `credentials` with `npm run gen:depcruise` and the `docs/architecture.md` table; `e2e/credentials/add.spec.ts` proves no input accepts a secret and a typed token is refused, at 390, 768 and 1440. (AC-F12-1.2, AC-F12-2.1) (#30)

- [x] T018 [US2] Failure words in `server/src/sections/sync/app/sources.ts` and `web/src/sections/credentials/`: the mock scenarios `expired-token`, `sso-required`, a repo the token cannot read, and an offline platform each map to one `credential_status.last_result` value (`rejected`, `sso-required`, `no-access`, `unreachable`) and one sentence and an action ("The token was rejected. Renew it and Test again", the SSO organisation, the repository named), shown in the panel and in the add flow; `server/test/credentials-test.test.ts` and `e2e/credentials/test.spec.ts`. **Progress:** the four words were in T016 (`rejected`, `sso-required`, `no-access`, `unreachable`); this adds an `access` check in `server/src/sections/sync/app/sources.ts` and `server/src/sections/sync/domain/credential-checks.ts` that names the organisations that need single sign-on and the organisations or repositories the credential cannot read (from what discovery last found; Test asks the platform again about the places it is about to name, and leaves out archived places and the ones the user excluded, read through the same `sync.excluded` cascade sync uses), given to the sources service in `server/src/service-handlers.ts` and `server/src/bin/dev-sources.ts` (one line each), names the organisation when the platform's sign-in address does, and in `web/src/sections/credentials/` says what to do beside the last test. `access` is added to the check ids in `packages/shared/src/api.ts`. The add flow shows the same words, from the Sources connect error. (AC-F12-2.1) (#524)
## Phase 5: US4 Warnings before it breaks

- [x] T019 [US4] Permission warnings: `server/src/sections/credentials/domain/perms.ts` writing `credential_status.perms_warning` (`group-readable` or `world-readable` with the mode, data-model.md; a mode with any `0o077` bit, test first for 0600, 0640, 0644, 0777 and a platform without modes), `adapters` stat at load and at Test, the warning on the source row in `web/src/sections/credentials/` and `e2e/credentials/warnings.spec.ts`. (AC-F12-4.1) **Progress:** `domain/perms.ts` (`permsFinding(mode, platform)`, `modeText`), `adapters/file-mode.ts` (stat of the permission bits only) and `app/warnings.ts` write `permsWarning` and `permsMode` (`0640`, the form chmod writes) when a token file or key is loaded for use, at each Test (`recordStatus`) and when the overview is read, and clear them when the file is fixed; the row says the mode and `chmod 600 <file name>`, never the folder. `group-readable` is any group bit without a world bit, `world-readable` any world bit. (#525)

- [x] T020 [US4] Expiry: `server/src/sections/credentials/domain/expiry.ts` (14 days, a fixed clock, the platform's date wins over the recorded one), the warning on the source, and `expiringCredentials(now)` exported through `server/src/sections/credentials/index.ts` as the Critical system item when the source has open PRs (the count injected from sync where the API is composed in `server/src/bin/`); `e2e/credentials/warnings.spec.ts`. (AC-F12-4.2) **Progress:** `domain/expiry.ts` (`expiryOf`: 14 days inclusive, the platform's date over the recorded one) and `service.expiringCredentials(now)`, re-exported as `expiringCredentials(service, now)` from `index.ts`, return each credential ending within 14 days or already ended, soonest first, with `openPrs` and `critical` (any open PR depends on it); the count is `createSqliteOpenPrCount` in `server/src/sections/storage/adapters/sqlite-open-pr-count.ts` (open PRs under the credential's scope), given to the service in `server/src/credentials-wiring.ts`, where the API is composed. Focus (F03) and the system-item list render the Critical item from it. (#526)

- [x] T021 [P] [US4] Events and Activity: `credential.status.changed` appended when a user-visible status changes, and one Activity `credentials` entry per credential per day for `expiring`, `failed` and `unavailable`, in `server/src/sections/credentials/app/warnings.ts`; the entries carry the name and id, never the locator or a value; a test that the Activity text passes the scan. (AC-F12-4.2) **Progress:** `app/warnings.ts`: one `credential.status.changed` event for each permission change, each new result and each state and date of an expiry (the log's own key keeps one of each), and one Activity `credentials` entry per credential per day for `expiring`, `failed` and `unavailable` (`ref` is the name and id), through `server/src/credentials-wiring.ts`; a reference that cannot be read is one `unavailable` result when it begins, cleared when it reads again. `server/test/credentials-warnings.test.ts` scans the entries and events. (#527)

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

- [x] T033 [US1] Git access: user git and ssh configuration no longer applies, the askpass helper is written safely, a truncated key answers no (bug, found by the agent review trial #583). In `server/src/sections/credentials/adapters`: every builder sets `GIT_CONFIG_GLOBAL` to the null device and `GIT_CONFIG_NOSYSTEM=1`, and the ssh builders pass `-F` with it, so `url.*.insteadOf`, `http.extraHeader` or an ssh `Host` block cannot redirect or alter the call (what is kept: the proxy variables and the agent socket, which are environment); `installAskpass` writes a temporary file and renames it, and sets the mode every time; `keyNeedsPassphrase` answers no for a key with fewer than four bytes after the magic. Plan D7 and the file header say the same. Proofs in `git-access.test.ts`, per AC-F12-1.1. (#607)


## Phase 9: Convergence

Appended by `/speckit-converge` over US1 (T015), US2 (T018) and US4 (T019 to T021), run from `main` after #658. Checked: AC-F12-1.3, AC-F12-2.1, AC-F12-4.1, AC-F12-4.2, FR-001 to FR-003, FR-005, FR-007, FR-010, FR-011, SC-F12-1, plan D6 and D8, and the constitution's V and IX. Not assessed: US3 and US6 (T023 to T028, not started), T022 (Renew) and T011 (deferred by the owner).

- [x] T034 Show the expiring credential as a Critical system item: call `expiringCredentials(now)` from the system-item list that Focus and the Full queue use (DEP-4), with a test that a credential ending in 10 days with an open PR is Critical and one with none is not, per AC-F12-4.2 (partial) (#661)

- [x] T035 Show the permission and expiry warnings on the source's card in Settings → Sources, with a link to the credential, at the three widths, per AC-F12-4.1 and AC-F12-4.2 (partial) **Progress:** `warningsFor(credentials, sourceId, now)` in `web/src/sections/credentials/labels.ts` (permissions and expiry, the platform's date first; names the credential, never a path); `SourcesPanel` reads the credentials and each card in `web/src/sections/sync/SourcesPanel.tsx` lists them with a "Show it in Credentials" button (`showCredential` moves focus to the row; the URL hash is the app's own, so no hash link). The Credentials row now also takes the platform's date before the recorded one, as `expiry.ts` does. Tests: `SourcesPanel.credentials.test.tsx`, `e2e/sync/credential-warnings.spec.ts` at three widths. (#662)

- [x] T036 Record the platform's token expiry when a sync cycle reads the identity (a small addition at the identity read in `server/src/sections/sync/app/`), and test it with the mock reporting an expiry 10 days away on a fixed clock, per AC-F12-4.2 and the US4 independent test (partial) **Progress:** `createIdentityCapture` (`server/src/sections/sync/app/identity-capture.ts`) takes the credentials service and, each cycle, records `tokenExpiresAt` on the source's API credential when it differs from what is kept (never fails the cycle). On GitHub, which reports expiry, a good read with no date clears the date kept from a replaced token; on Azure DevOps, which never reports one, no date changes nothing; `server/src/worker-handlers.ts` passes the service it already builds. `server/test/credentials-sync-expiry.test.ts` runs the real GitHub connector against the mock reporting a token that ends ten days after the fixed clock. (#663)

- [x] T037 Refresh the Credentials panel on `credential.status.changed`: a live key for the event and a re-read in `web/src/sections/credentials/`, tested over a fake live stream, per FR-011 (partial) **Progress:** `LIVE_KEY_CREDENTIALS` in `packages/shared/src/api.ts`; `credentialLiveKeys` in `server/src/sections/credentials/domain/live-keys.ts` maps `credential.status.changed` to it, added to the key function in `server/src/service-handlers.ts` and `server/src/bin/dev-sources.ts` (one branch each); `CredentialsPanel` takes `live` and reads in place, keeping what is shown if the read fails; `web/src/main.tsx` passes `browserLive`. `server/test/credentials-live.test.ts` runs it through the real service. (#664)

**Result** (`/speckit-converge`): four tasks appended, none CRITICAL; T034 and T035 are HIGH, T036 and T037 MEDIUM. Every AC checked has a tagged proof, and the two earlier fixes from review (Test asks again and leaves out excluded places, #642; an expiring and failing credential gets both Activity entries, in this PR) are in. Constitution V holds: the canary scan covers the database, logs, responses, files and the export for every v0.1 kind that keeps a token, the warnings and Activity carry the name and id and no locator, and a path never leaves the server in a warning (the fix names the file only). Out of scope by decision and not a gap: `env` (owner, 2026-12-17) and the GitHub App (T011).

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
| #514 to #521 | the reference kinds, the service and API (T011 is #519, deferred out of v0.1) | T006 to T013 |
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
| #607 | git access: user config, askpass write, truncated key (bug) | T033 |

F01's T036 (#306) and T042 (#380) stay with F01 and close with T014's wiring (#29).
