# Dependencies and licences

Decided by the owner on 2026-12-16 ([#151](https://github.com/wdonaldson/side-car/issues/151)).

## Licences

| Allowed | Allowed with a note | Not allowed |
|---|---|---|
| MIT, ISC, BSD-2-Clause, BSD-3-Clause, Apache-2.0, 0BSD, CC0-1.0, Unlicense, BlueOak-1.0.0, Python-2.0 | MPL-2.0 (file-level copyleft; unmodified use only), CC-BY-4.0 (docs and data only), **PM2 under AGPL-3.0** (see below) | GPL and AGPL other than PM2, LGPL in bundled UI code, SSPL, BUSL, Commons Clause, unlicensed or unknown |

- **PM2** is used unmodified, pinned as a local dependency and started only by the `prdash` launcher ([ADR-0020](../adr/0020-packaging-upgrades-and-versioning.md)). We don't modify or link it into our code. Whoever owns legal review for a client confirms this before rollout there.
- **Development-only exceptions** (nothing ships): MIT-0 and PSF-2.0, both permissive and outside the table. They pass only for a package that is a development dependency; in production they fail.
- A new dependency under "allowed with a note" or outside the table needs a line in the PR saying why, and the owner's approval.

## Checks

- `check:licences` (`scripts/check-licences.ts`, in `npm run ci`) reads `package-lock.json`. It fails on a "not allowed" licence or an unknown one in production or development, naming the package and its licence, and lists every "allowed with a note" package. SPDX expressions are evaluated: `OR` takes the better side, `AND` the worse. AGPL passes only for `pm2` and `@pm2/*`. An old-style `licenses` list is read as alternatives, and the SPDX look-alike `Apache-2` as Apache-2.0. The allow lists are constants at the top of the script; changing them is a policy change.
- Each release ships an SBOM (CycloneDX 1.5) generated from the lockfile: `npm run sbom` writes `dist/sbom.cdx.json`. It is not part of `ci`.
- Dependabot (`.github/dependabot.yml`): weekly, grouped by ecosystem (npm production, npm development; GitHub Actions is added with the first workflow); security updates immediately (a repository setting, not part of the file). Major versions are separate PRs.

## Adding a dependency

Prefer the standard library and what we already use. A new runtime dependency needs: a reason in the PR, its licence, its maintenance state (last release, open security advisories) and its install size.
