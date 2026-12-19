## Sending a change

1. **Claim the issue with a draft PR.** Branch from `main`, make an empty commit `claim: #N`, push it, and open a draft PR titled `<summary> (#N)` whose body includes `Closes #N`. The lowest-numbered open PR for an issue wins. You can also comment `/claim` on the issue to hold it before you have a branch.
2. **One issue, one topic.** Keep unrelated fixes out. Open a new issue for them.
3. **Update the spec in the same PR** if you change behaviour, including the spec's status table.
4. **Run `npm run ci`** before every commit.
5. **Show it.** For anything a user can see, attach screenshots or a short recording made with the fixture data. Never use real company code, names or credentials.
6. **Fill in the PR template**, mark the PR ready, and respond to review. The maintainer adds `approved-for-ci` to run the expensive checks (`npm run perf`, visual snapshots); a pull request runs the static checks, and the unit, story and Playwright tests of the sections it touches and the sections that depend on them (every one when a shared root changes), on Linux in Chromium; a merge-train pull request (`train/*`) and main run everything, including `perf`, visual snapshots and all tests. Windows, macOS, Firefox and WebKit run by hand (`cross-browser.yml`). [Workflows](docs/practices/repo-and-ci-practices.md#7-this-repositorys-workflows). Merges are squash merges.

Don't push only to catch up with `main`. If you need to push anyway and there's a conflict, rebase onto `main` and push your branch with `--force-with-lease`.
