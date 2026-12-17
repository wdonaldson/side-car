**Feature F12** · Credentials · **Milestones:** M1 (per source), M4 (per project and repo overrides) · **Priority:** P0

> **This epic is the source of truth for the feature's scope.** Its sub-issues are the outstanding work. Build it with spec-kit: `/speckit-github-pull 13` ([how](https://github.com/wdonaldson/side-car/blob/main/docs/development-model.md#from-epic-to-code-spec-kit)). Change scope here first; acceptance-criterion IDs never change meaning.

## Problem

Each source needs API access (to read PRs and post reviews) and git access (to fetch PR refs into worktrees). Some projects need their own token or a service account, and some repos use a deploy key.

## User stories

- **US1 (P1)** As a user, I point the app at my existing PAT files, SSH keys or `gh` / `az` login instead of pasting secrets.
- **US2 (P1)** As a user, I test a source and see its identity, scopes, status and expiry.
- **US3 (P2)** As a user, I override credentials for a project (a project-scoped PAT) or a repo (a read-only deploy key).
- **US4 (P1)** As a user, I'm warned before a PAT expires or when a key file has loose permissions.

- **US6 (P1)** As a reviewer, everything the app posts is posted as me, never as a shared or service account, and "me" means my own account even when a project syncs through a service account.

## Visuals

From the [walkthrough](https://github.com/wdonaldson/side-car/blob/main/docs/learn/README.md) (sample data). Each caption ends with the deep link to open in `docs/learn/review-queue.html`. Re-take with `scripts/shoot-visuals.sh docs/visuals/F12-credentials`. The acceptance criteria win where a picture differs.

<table>
<tr><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F12-credentials/settings-credentials.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F12-credentials/settings-credentials.png" width="420"></a><br><sub>Global overview: every source and override with its API and git access, status and expiry<br><code>#tab=settings&scope=global&stab=creds</code></sub></td><td width="50%"><a href="https://github.com/wdonaldson/side-car/blob/main/docs/visuals/F12-credentials/settings-credentials-project.png"><img src="https://raw.githubusercontent.com/wdonaldson/side-car/main/docs/visuals/F12-credentials/settings-credentials-project.png" width="420"></a><br><sub>A project-level credential override<br><code>#tab=settings&scope=ado-eng/Billing&stab=creds&adv=1</code></sub></td></tr>
</table>

## Behaviour

- **API access**:
  - GitHub: gh CLI login, PAT file, PAT in the OS keychain, GitHub App.
  - ADO: PAT file, PAT in the OS keychain, Entra ID (`az login`).
- **Git access**: SSH key file, ssh-agent, or HTTPS with the API PAT.
- Set at the source level; override at the project or repo level ([ADR-0006](https://github.com/wdonaldson/side-car/blob/main/docs/adr/0006-settings-scope-cascade.md)).
- **Global overview**: every source and every override, with its effective API and git access, status and notes (scopes, expiry), plus Test and Edit.
- **Add a source**: choose the platform and URL, then the API and git access; Test and add.
- **Test**: calls the API (identity, scopes) and does a `git ls-remote` with the git access.
- Stored by reference only ([ADR-0005](https://github.com/wdonaldson/side-car/blob/main/docs/adr/0005-secrets-by-reference.md)). Passphrase-protected keys go through ssh-agent.

## Acceptance criteria

### US1 References only
- [ ] **AC-F12-1.1** **Given** each method (gh CLI login, PAT file, PAT in keychain, GitHub App; ADO PAT file, keychain, `az login`; SSH key file, ssh-agent, HTTPS with the API PAT), **when** configured, **then** it works against fixture or recorded responses.
- [ ] **AC-F12-1.2** **Given** the credential form, **when** rendered, **then** there is no field that accepts a pasted secret; keychain entries are created by the OS prompt.
- [ ] **AC-F12-1.3** **Given** any credential, **when** the database, logs, exports and API responses are scanned, **then** no secret appears (`check:secrets` and a test).

### US2 Test
- [ ] **AC-F12-2.1** **Given** Test on a source, **when** run, **then** it calls the API (identity, scopes) and does a `git ls-remote`, and shows the result.

### US3 Overrides
- [ ] **AC-F12-3.1** **Given** a project override, **when** that project's repos sync, **then** it is used for them only; a repo override for that repo only.

### US4 Warnings
- [ ] **AC-F12-4.1** **Given** a group- or world-readable PAT or key file, **when** loaded, **then** a warning shows on the source.
- [ ] **AC-F12-4.2** **Given** a known PAT expiry within 14 days, **when** the app runs, **then** a warning shows on the source and as a Critical system item if PRs depend on it.

### US6 Posting as yourself
- [ ] **AC-F12-6.1** **Given** each source, **when** set up, **then** the user's own platform account is recorded separately from the credential used to sync (`platform_account`), and "requested from me", mentions and ownership use the user's account.
- [ ] **AC-F12-6.2** **Given** a scope whose credential is a service account or a shared token, **when** the user tries to comment, vote, merge or reassign, **then** the app refuses with "Add your personal credential to post here" and offers to add one; it never posts as the service account.
- [ ] **AC-F12-6.3** **Given** any confirmation dialog for a post, **when** shown, **then** it names the account that will post.

## Edge cases

- A passphrase-protected key goes through ssh-agent; the app never asks for the passphrase.
- A PAT file is replaced on disk: the next sync uses the new one.

## Platform notes

**Editions and auth (owner's decision, 2026-12-16, [#145](https://github.com/wdonaldson/side-car/issues/145)):**
- GitHub.com, GitHub Enterprise Cloud (including data-residency hosts) and GitHub Enterprise Server; Azure DevOps Services and Azure DevOps Server (on-premises collections).
- Azure DevOps: PATs, referenced by file path or keychain entry. GitHub: SSH keys for git operations; the API needs a token (an existing `gh` login, a fine-grained PAT, or a GitHub App later), because GitHub's API doesn't accept SSH keys.
- Corporate networks: HTTPS proxy, custom CA bundles, SSO-authorised tokens (a 403 asking for SSO says what to do), IP allow-lists documented.
- Every edition and auth path is proven against the mock servers ([ADR-0022](https://github.com/wdonaldson/side-car/blob/main/docs/adr/0022-mock-platforms-engine-and-storybook.md)).

## Success measures

- **SC-F12-1** Zero secrets found by the scanner across the pilot's exports and diagnostics bundles.

## Slices

The sub-issues of this epic deliver it; each names the acceptance criteria it covers. The owner closes the epic when every sub-issue is closed and converge reports Converged.

## Execution (spec-kit)

<!-- speckit:execution:start -->
Not pulled yet.
<!-- speckit:execution:end -->

