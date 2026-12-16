# 0020: Packaging, upgrades and versioning

- Status: **Accepted** (owner, 2026-12-16)
- Date: 2026-12-16
- Deciders: owner

## Context

AC-F00-6.1 and 6.3 require a documented install and upgrade path that runs entirely on the user's machine, keeps settings, drafts and history, backs up before migrating and shows the running version (#111). PM2 must run the service and worker, but the spec also requires the app to run without it.

## Decision

- **Install**: `npx prdash` to try, `npm i -g prdash` to keep. Node 22 LTS is a prerequisite. No hosted component.
- **Launcher** (`server/src/bin/prdash.ts`, the only code that imports `pm2`): `start`, `stop`, `status`, `open`, `run` (foreground, no PM2), `pause`, `resume`, `logs`, `diag`, `autostart on|off`, `disable`, `uninstall`. PM2 is a **pinned local dependency** driven through its API with the repo's `ecosystem.config.cjs`; no global PM2 install.
- **Per-launch token**: written to `<dataDir>/run/token` (0600) at each service start; `prdash open` opens the browser with it in the URL fragment. After a restart, open tabs get 401 and show "The service restarted: run `prdash open`".
- **Upgrade**: install the new version, then `prdash start`. It drains the running worker, backs up, migrates and resumes ([ADR-0009](0009-background-operations-lifecycle.md), [ADR-0010](0010-storage-ports-ids-and-migrations.md)). Settings, drafts, history and Activity live in the database and survive. Settings → About shows app, contract, schema and export versions and the migration history.
- **Versions**: semver for the app; a semver per contract ([ADR-0013](0013-extension-registry-and-versioning.md)); an integer schema version; a semver for the criteria schema, fact catalogue, theme packs and the export format. Compatibility: importers accept the current and previous export version; a database newer than the app refuses to start.
- **Export**: `prdash-export` v1, a zip with a manifest and per-section NDJSON or JSON files (settings, credential placeholders, prompts, criteria, packs, review state, opt-in drafts, runs, actions, pseudonymized metrics). It excludes the platform cache, worktrees, logs and secrets, and passes the secret scan before it is written.
- **Later**: a desktop shell (Tauri) if users want a tray and a window.

## Consequences

- One command to install, one to start; works with or without PM2.
- PM2's licence (AGPL-3.0) applies to a dependency we ship unmodified; the owner should confirm this is acceptable (owner decision 12).
- Windows is best effort until PM2 signals and startup are proven there.

## Alternatives considered

| Option | Why it lost |
|---|---|
| Global PM2 install | An extra step and version drift between users |
| The app supervises its own worker, no PM2 | Contradicts the constitution's Node + PM2 constraint; reimplements restart and backoff |
| Desktop shell now | Not needed to prove the queue; adds signing and update infrastructure |
| Docker | Heavy for a laptop tool; breaks keychain and local clone access |
| Token kept across restarts | Weakens "per launch" in constitution V |
