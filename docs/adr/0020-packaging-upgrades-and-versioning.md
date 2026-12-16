# 0020: Packaging, upgrades and versioning

- Status: **Accepted** (owner, 2026-12-16)
- Date: 2026-12-16
- Deciders: owner

## Context

AC-F00-6.1 and 6.3 require a documented install and upgrade path that runs entirely on the user's machine, keeps settings, drafts and history, backs up before migrating and shows the running version (#111). PM2 must run the service and worker, but the spec also requires the app to run without it.

## Decision

- **Install**: `npx prdash` to try, `npm i -g prdash` to keep. Node 22 LTS is a prerequisite. No hosted component.
- **Launcher** (`server/src/bin/prdash.ts`, the only code that imports `pm2`): `start`, `stop`, `status`, `open`, `run` (foreground, no PM2), `pause`, `resume`, `logs`, `diag`, `autostart on|off`, `disable`, `uninstall`. PM2 is a **pinned local dependency** driven through its API with the repo's `ecosystem.config.cjs`; no global PM2 install.
- **Per-launch token**: written to `<dataDir>/run/token` (0600) at each service start; `prdash open` opens the browser with a one-time launch code made from it (see As built). After a restart, open tabs get 401 and show "The service restarted: run `prdash open`".
- **Upgrade**: install the new version, then `prdash start`. It drains the running worker, backs up, migrates and resumes ([ADR-0009](0009-background-operations-lifecycle.md), [ADR-0010](0010-storage-ports-ids-and-migrations.md)). Settings, drafts, history and Activity live in the database and survive. Settings → About shows app, contract, schema and export versions and the migration history.
- **Versions**: semver for the app; a semver per contract ([ADR-0013](0013-extension-registry-and-versioning.md)); an integer schema version; a semver for the criteria schema, fact catalogue, theme packs and the export format. Compatibility: importers accept the current and previous export version; a database newer than the app refuses to start.
- **Export**: `prdash-export` v1, a zip with a manifest and per-section NDJSON or JSON files (settings, credential placeholders, prompts, criteria, packs, review state, opt-in drafts, runs, actions, pseudonymized metrics). It excludes the platform cache, worktrees, logs and secrets, and passes the secret scan before it is written.
- **Later**: a desktop shell (Tauri) if users want a tray and a window.

## Consequences

- One command to install, one to start; works with or without PM2.
- PM2's licence (AGPL-3.0) applies to a dependency we ship unmodified; the owner should confirm this is acceptable (owner decision 12).
- Windows is best effort until PM2 signals and startup are proven there.

## As built

What the launcher and the release build do today, and what is still to come. The decision above stands.

- **Release**: `npm run release` builds the web and writes `dist/release/prdash-<version>.tgz` (and its `.sha256`): the built web, the server compiled to plain JavaScript with esbuild (no tsx, no build step on the user's machine), `ecosystem.config.cjs` pointing PM2 at the compiled files, and a `package.json` whose dependencies are the packages the bundles import (better-sqlite3 is native, so npm installs it for the user's platform). `npm install -g <tarball>` installs it. The version is `server/package.json`'s, which must equal the root's and be semver. Publishing to a registry is separate and not done here.
- **Upgrade**: install the new version, then `prdash upgrade`: check the database is not newer than this build, drain the worker (running reviews finish; on a timeout nothing is changed), stop, back up and migrate (a failed migration is restored from its backup, ADR-0010), start. The worker is drained before it is stopped because a stopped worker cannot finish its reviews. `prdash start` still migrates and starts, but leaves a running service alone and says to run `prdash upgrade`.
- **Rollback**: `prdash rollback --list` shows the pre-migration backups; `prdash rollback --yes` stops everything, puts the newest back (or `--backup <name>`), keeps the database it replaced beside it as `prdash-rolledback-*.db`, and says which version to install again.
- **Version guard**: `start` and `upgrade` refuse a database whose schema is newer than the build, before anything is drained, stopped or backed up, naming the version that last opened it. The service and the worker refuse it too, and exit with 78, which PM2 does not restart (`stop_exit_codes`), so a stale build left under PM2 stops with its reason in the log instead of looping. `prdash version` and `prdash status` show the app version, the schema version and the version of the running service.
- **Start at login**: `prdash autostart on|off|status` installs and removes one entry for this user, marked as ours and said plainly: a launchd agent (macOS), a systemd user unit (Linux) or a Task Scheduler logon task (Windows, best effort and not yet proven on a real machine). `disable` and `uninstall` remove only that entry; a same-named entry we did not write is left alone.
- **Token file and `prdash open`**: the service writes a new token to `<dataDir>/run/token` (owner-only, in a 0700 folder) at every start and removes it at stop; `run/service.json` holds the port and the address without a token, and `prdash start` prints that address, never the token. `prdash open` reads the token file and makes a launch code: a one-time value (60 seconds, spent on first use) that is a keyed hash of a random nonce, so it does not contain the token. The browser is given `http://127.0.0.1:<port>/?launch=<code>`; the service spends the code, sets the session cookie and redirects to the same path without the query, so the address bar, the history and the opener's command line hold nothing that works twice. This replaces the URL fragment in the first decision: a fragment never reaches the server, so using it would need script in the page to hand the token over, and the token would still be in the address. `--print` prints the launch URL for a machine with no browser. Tests use a fake opener; `$BROWSER` is honoured.
- **`prdash run <pr>`**: queues one manual `review.run` job (a `gh:` or `ado:` reference, `owner/repo#N`, or the pull request's address) and prints its job id. Manual runs skip active hours and the cost breaker, as the rules say; pause all still stops them, and the command says so. The foreground, no-PM2 mode named above is not built; this is the use of `run` that is. It posts nothing.
- **`prdash diag`**: gathers the recent logs, the Activity tail, versions (app, Node, platform, schema), settings (credential references only) and `sections.json`, and writes the support bundle through `buildDiagnosticsBundle` to `<dataDir>/diagnostics` (or `--out`), printing the path. Secrets, home folders and names are removed or replaced unless `--include-names`; the bundle is scanned before it is written, and the launch token is never read. Nothing is uploaded.
- **Not built yet**: the export, and the About panel in Settings (the API's version route reports only `app` and `api`).

## Alternatives considered

| Option | Why it lost |
|---|---|
| Global PM2 install | An extra step and version drift between users |
| The app supervises its own worker, no PM2 | Contradicts the constitution's Node + PM2 constraint; reimplements restart and backoff |
| Desktop shell now | Not needed to prove the queue; adds signing and update infrastructure |
| Docker | Heavy for a laptop tool; breaks keychain and local clone access |
| Token kept across restarts | Weakens "per launch" in constitution V |
