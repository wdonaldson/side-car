# Dependencies and licences

Decided by the owner on 2026-12-16 ([#151](https://github.com/wdonaldson/pr-review-dash/issues/151)).

## Licences

| Allowed | Allowed with a note | Not allowed |
|---|---|---|
| MIT, ISC, BSD-2-Clause, BSD-3-Clause, Apache-2.0, 0BSD, CC0-1.0, Unlicense, BlueOak-1.0.0, Python-2.0 | MPL-2.0 (file-level copyleft; unmodified use only), CC-BY-4.0 (docs and data only), **PM2 under AGPL-3.0** (see below) | GPL and AGPL other than PM2, LGPL in bundled UI code, SSPL, BUSL, Commons Clause, unlicensed or unknown |

- **PM2** is used unmodified, pinned as a local dependency and started only by the `prdash` launcher ([ADR-0020](../adr/0020-packaging-upgrades-and-versioning.md)). We don't modify or link it into our code. Whoever owns legal review for a client confirms this before rollout there.
- A new dependency under "allowed with a note" or outside the table needs a line in the PR saying why, and the owner's approval.

## Checks

- `check:licences` in the gate fails on a "not allowed" licence or an unknown one, and lists every "allowed with a note" package.
- Each release ships an SBOM (CycloneDX) generated from the lockfile.
- Dependabot: weekly, grouped by ecosystem (npm production, npm development, GitHub Actions); security updates immediately. Major versions are separate PRs.

## Adding a dependency

Prefer the standard library and what we already use. A new runtime dependency needs: a reason in the PR, its licence, its maintenance state (last release, open security advisories) and its install size.
