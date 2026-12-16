# 0005: Secrets are stored by reference

- Status: Accepted
- Date: 2026-12-16
- Deciders: owner

## Context

The app needs PATs, SSH keys, API keys and license keys for many orgs and projects. A local database file is easy to copy, back up or attach to a bug report.

## Decision

- Store only a reference: a file path (PAT file, SSH private key, license key file), an OS keychain item name, an environment variable name, or "use the existing CLI login" (`gh`, `az`, `claude`).
- Read the secret at the moment of use, and pass it only to the process or request that needs it.
- Never write a secret to the database, logs, prompts, crash reports, exports or the UI. Redact anything that looks like a token in logs.
- When a key is pasted in the UI, write it straight to the OS keychain and store the item name.
- Warn when a referenced file is readable by group or others, and 14 days before a known expiry.

## Consequences

- Exports and backups are safe to share.
- Users manage token files themselves; the UI helps with Browse and Test.

## Alternatives considered

| Option | Why it lost |
|---|---|
| Store secrets in the database, encrypted | The file is easy to copy, back up or attach to a bug report, and the key has to live somewhere on the same machine |
| OS keychain only | Excludes PAT files, SSH keys and existing CLI logins that users already have and manage |
| Environment variables only | Fits one secret per process, not one credential per org, project or repo ([ADR-0006](0006-settings-scope-cascade.md)); kept as one reference kind |
| Paste a key into the UI and keep it in the app | The secret would be in the app's own state; a pasted key goes straight to the keychain and only the item name is stored |
