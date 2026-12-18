# 0024: Sample data is a served in-memory world, seeded from a pack made from the mocks

- Status: **Accepted** (product owner, 2026-12-17, decision D21 on [#679](https://github.com/wdonaldson/side-car/issues/679), F18 story 8)
- Date: 2026-12-17
- Deciders: product owner
- Extends [ADR-0022](0022-mock-platforms-engine-and-storybook.md); adds a section to [ADR-0007](0007-sections-and-dependency-rule.md)

## Context

The owner decided (D16, #679) that with no source connected the empty state offers "Try with sample data": the made-up PRs of the mock scenarios, every screen labelled, nothing synced or stored as real, never mixed with real data, one click to leave. The mocks are development dependencies (ADR-0022); they must not be in the production path.

## Decision

- **A pack, not the mocks.** `server/src/bin/build-sample-pack.ts` (development tooling) runs the `default` mock scenario through the app's real sync into a throw-away database and writes a per-table dump over an allow-list (never credentials, jobs, settings, Activity or events; a test fails on a table with no decision) to a committed `sample-pack.json`, with timestamps as offsets and links rewritten to a made-up host. `npm run check:sample` rebuilds it and fails on a difference. The release contains the JSON and no mock code, enforced by a dependency rule and a bundle test.
- **A world, not fixtures.** A new server section `sample` (tier 7) builds an **in-memory** SQLite database from the pack, with times moved to now, and constructs the same read services over it, so filters, sorting, counts and search are the real ones.
- **Served under its own prefix.** The shared route table's read routes are answered under `/sample` as their `GET` handlers only; every write and every other route answers `409 sample-data`. The section's only read of the real database is the number of sources, on every request: at one or more, `409 sample-ended`. No sample handler is given the real database handle.
- **Two clients in the shell.** Data screens get the sample client while sample data is on; Settings, Sources, Credentials, About and the data-state read always get the real one. The choice is held in the tab's session storage.

## Consequences

- Sample data costs a JSON file and a section; nothing in the real data folder changes, and leaving it is dropping a flag.
- The read services must take a database handle (or a memory adapter); where one does not, a small port is added in that section (F18 T035 finds out first).
- A schema change fails `check:sample` until the pack is rebuilt, which is the intent.
- **The pack stays committed (F00 T089, ADR-0025).** It is generated, and building it takes under a second and gives the same bytes every time, but it is not left out of the repository: the running service must read it with no mocks (the mocks are development dependencies and never in the production path), a fresh clone, the sample section's tests, the browser tests, `npm run dev` and the release all read the file, and each would need a build step ahead of it that can fail or be forgotten. What conflicts is only a rebuild after two PRs changed the `default` scenario or the schema: take either side of the file and run `npm run build:sample`, which gives the merged result. `.gitattributes` marks the file as generated so reviews collapse it, and `check:sample` (in `npm run ci`) fails when it is stale.
- The mock scenarios' made-up names appear in the product (Contoso, Acme style); they are labelled as sample on every screen.

## Alternatives considered

| Option | Against |
|---|---|
| Run the mock platform servers inside the app | The mocks and their ports and git repositories in the production path; network activity the no-telemetry allowlist (ADR-0021) would have to excuse |
| Sample rows in the real database behind a flag | Stored, mixable with real data; leaving is a delete |
| Precomputed JSON per route and query | Filters, search, sorting and counts become a copy that drifts; the first new query parameter breaks it |
| Fixtures in the web bundle | Bloats every bundle and duplicates the read model |
