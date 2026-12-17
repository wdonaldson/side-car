# 0005: Secrets are stored by reference

- Status: Accepted. Amended (2026-12-17, owner): no field in the app accepts a pasted secret (F12, AC-F12-1.2).
- Date: 2026-12-16
- Deciders: owner

## Context

The app needs PATs, SSH keys, API keys and license keys for many orgs and projects. A local database file is easy to copy, back up or attach to a bug report.

## Decision

- Store only a reference: a file path (PAT file, SSH private key, license key file), an OS keychain item name, an environment variable name, or "use the existing CLI login" (`gh`, `az`, `claude`).
- Read the secret at the moment of use, and pass it only to the process or request that needs it.
- Never write a secret to the database, logs, prompts, crash reports, exports or the UI. Redact anything that looks like a token in logs.
- No field in the app accepts a pasted secret, in any form. A keychain item is created by the user through the operating system's own prompt or tools, never by the app writing a value it was given; the app stores only the item name. (This replaces the first version's "write a pasted key straight to the OS keychain".)
- Warn when a referenced file is readable by group or others, and 14 days before a known expiry.

## Consequences

- Exports and backups are safe to share.
- Users manage token files themselves; the UI helps with Browse and Test.

## One place starts a credential tool

Reading a secret through a tool (`gh auth token`, `az account get-access-token`, the keychain's `security` and `secret-tool`, `ssh-add`, the `git` probe) starts a process. `credentials` is tier 1 and `workspace` depends on it, so it cannot ask `workspace` to run them. One file, `server/src/sections/credentials/adapters/run-tool.ts`, may import `child_process`: a fixed set of programs, argument lists with no shell, an allowlisted environment, a time limit and an output limit, and stderr scrubbed of anything token-shaped. The dependency rule allows that file and no other file of the section (added 2026-12-17 with F12 T004).

## Alternatives considered

| Option | Why it lost |
|---|---|
| Store secrets in the database, encrypted | The file is easy to copy, back up or attach to a bug report, and the key has to live somewhere on the same machine |
| OS keychain only | Excludes PAT files, SSH keys and existing CLI logins that users already have and manage |
| Environment variables only | Fits one secret per process, not one credential per org, project or repo ([ADR-0006](0006-settings-scope-cascade.md)); kept as one reference kind |
| Paste a key into the UI and keep it in the app | The secret would be in the app's own state. The first version allowed a pasted key to go straight to the keychain; the owner removed that on 2026-12-17: a pasted value would still pass through the UI, the API and the process, which the by-reference rule exists to avoid |
