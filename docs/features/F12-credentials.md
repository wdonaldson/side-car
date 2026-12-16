# F12 Credentials

**Epic:** [#13](https://github.com/wdonaldson/pr-review-dash/issues/13)

- Milestone: M1 (per source), M4 (per project and repo overrides)
- Status: Specified
- Prototype: Settings → Credentials

## Problem

Each source needs API access (to read PRs and post reviews) and git access (to fetch PR refs into worktrees). Some projects need their own token or a service account, and some repos use a deploy key.

## User stories

- As a user, I point the app at my existing PAT files and SSH keys, or my `gh` / `az` login, instead of pasting secrets.
- As a user, I override credentials for a project (a project-scoped PAT) or a repo (a read-only deploy key).
- As a user, I'm warned before a PAT expires or when a key file has loose permissions.

## Behaviour

- **API access**:
  - GitHub: gh CLI login, PAT file, PAT in the OS keychain, GitHub App.
  - ADO: PAT file, PAT in the OS keychain, Entra ID (`az login`).
- **Git access**: SSH key file, ssh-agent, or HTTPS with the API PAT.
- Set at the source level; override at the project or repo level ([ADR-0006](../adr/0006-settings-scope-cascade.md)).
- **Global overview**: every source and every override, with its effective API and git access, status and notes (scopes, expiry), plus Test and Edit.
- **Add a source**: choose the platform and URL, then the API and git access; Test and add.
- **Test**: calls the API (identity, scopes) and does a `git ls-remote` with the git access.
- Stored by reference only ([ADR-0005](../adr/0005-secrets-by-reference.md)). Passphrase-protected keys go through ssh-agent.

## Acceptance criteria

- [ ] Each method works for its platform against fixture or recorded responses, and Test reports identity and scopes.
- [ ] A project override is used for that project's repos only; a repo override for that repo only.
- [ ] Group- or world-readable PAT or key files raise a warning.
- [ ] A known PAT expiry within 14 days raises a warning on the source and in the top bar.
- [ ] No secret appears in the database, logs, exports or API responses (checked by `check:secrets` and a test that scans them).
