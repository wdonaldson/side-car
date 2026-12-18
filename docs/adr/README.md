# Architecture decision records

One file per decision. A decision is `Proposed` until the owner accepts it, then `Accepted`. To reverse an accepted decision, write a new ADR that supersedes it, and change only the old one's status line. An ADR that amends an accepted one says so; the older ADR's status line changes only when the amendment is accepted.

| ADR | Decision | Status |
|---|---|---|
| [0001](0001-tech-stack.md) | Tech stack: TypeScript on Node 22, Fastify, better-sqlite3, React + Vite, Vitest, Playwright, pino, PM2 | Accepted |
| [0002](0002-local-first-sqlite.md) | Local-first: one loopback service and one SQLite file per user | Accepted |
| [0003](0003-claude-p-in-worktrees.md) | Agentic review runs `claude -p` by default, in a detached worktree per PR | Accepted (amended by 0016) |
| [0004](0004-never-auto-post.md) | Nothing is posted to GitHub or ADO without an explicit user action | Accepted |
| [0005](0005-secrets-by-reference.md) | Secrets are stored by reference: file path, keychain item or CLI login | Accepted |
| [0006](0006-settings-scope-cascade.md) | Settings and credentials cascade Global → source → org or project → repo | Accepted (amended by 0015) |
| [0007](0007-sections-and-dependency-rule.md) | 21 sections in tiers; dependencies point down; checked from `sections.json` | Accepted (amended by 0023) |
| [0008](0008-process-model-and-job-queue.md) | Service and worker under PM2; SQLite job queue and event log as the only channel | Accepted (amended: dev.ts, foreground mode) |
| [0009](0009-background-operations-lifecycle.md) | Background operations: scheduler, start at login, single instance, catch-up, Pause all, drain on upgrade, cleanup | Accepted |
| [0010](0010-storage-ports-ids-and-migrations.md) | Async storage ports, ULIDs and natural keys, portable SQL, backup before migrations | Accepted |
| [0011](0011-change-event-pipeline.md) | Change events: snapshot plus log, platform-derived keys, cursors, backfill flag, dry-run replay | Accepted |
| [0012](0012-api-and-click-only-write-path.md) | Typed `/api/v1`; every platform write is an action with a click-bound id, through one section | Accepted |
| [0013](0013-extension-registry-and-versioning.md) | Built-in extensions in one registry file; semver per contract; CI gates version bumps | Accepted (amended: no contract version bumps before v0.1) |
| [0014](0014-criteria-engine.md) | One criteria engine over a versioned fact catalogue; floors in code (F17) | Accepted |
| [0015](0015-agent-cost-ledger-and-budgets.md) | Estimate, reserve and settle every run in a cost ledger; caps are ceilings | Accepted |
| [0016](0016-agent-sandbox-hardening.md) | Agent sandbox: no Bash, env allowlist, repo hooks and MCP not loaded, canary gate | Accepted |
| [0017](0017-logging-correlation-and-activity.md) | pino with namespaces, correlation ids and redaction; Activity log; diagnostics bundle | Accepted |
| [0018](0018-testing-by-section-and-ac-traceability.md) | Tests by section, affected-section gate, fixture server, AC traceability | Accepted |
| [0019](0019-hosted-seam.md) | Hosted seam: named ports, Principal, no `tenant_id`, loopback-only test | Accepted |
| [0020](0020-packaging-upgrades-and-versioning.md) | `npx prdash`, pinned PM2 behind a launcher, versions, upgrades, one export format | Accepted |
| [0021](0021-no-telemetry.md) | No telemetry; data stays on the machine; network-destination allowlist test | Accepted |
| [0022](0022-mock-platforms-engine-and-storybook.md) | Mock GitHub and Azure DevOps servers, a mock engine and Storybook as the build harness | Accepted |
| [0023](0023-ui-primitives-section.md) | The interface primitives are a web section, `ui`, that sections and the shell import | Accepted |
| [0024](0024-sample-data-world.md) | Sample data is a served in-memory world, seeded from a pack made from the mocks | Accepted |
| [0025](0025-hotspot-files-one-file-per-contribution.md) | Files every PR edits become one file per contribution, discovered or generated and checked | Accepted |

Template: copy [0000-template.md](0000-template.md). Open questions on these ADRs: [F00 owner decisions](../../specs/000-architecture-foundation/owner-decisions.md).
