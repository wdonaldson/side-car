# 0001: Tech stack

- Status: **Proposed.** Direction set by the owner on 2026-12-16: a **Node** stack, with **PM2** running the service and the background auto-review worker. The F00 plan ([specs/000-architecture-foundation/plan.md](../../specs/000-architecture-foundation/plan.md)) finalized the details below; the owner marks this Accepted.
- Date: 2026-12-16
- Deciders: owner

## Context

The app is a local service plus a web UI ([ADR-0002](0002-local-first-sqlite.md)), with a background worker for sync and auto-reviews. It calls the GitHub and Azure DevOps APIs, runs git and agent CLIs as child processes, stores data in SQLite, and renders large diffs fast. It will mostly be built by coding agents, so mainstream tools with strong typing, fast tests and plenty of examples matter more than raw performance.

## Decision (proposed)

- **Language:** TypeScript (strict) everywhere, as one npm workspace: `packages/core`, `packages/contracts`, `packages/shared`, `server`, `web` ([ADR-0007](0007-sections-and-dependency-rule.md)).
- **Runtime:** Node.js 22 LTS.
- **Service:** Fastify for HTTP and WebSocket (`@fastify/websocket`); **TypeBox** for every schema (API, settings keys, criteria, theme packs, exports).
- **Storage:** `better-sqlite3` in WAL mode behind async repository ports; plain SQL migrations ([ADR-0010](0010-storage-ports-ids-and-migrations.md)). ULIDs for ids.
- **Platforms:** `@octokit/graphql` and `@octokit/rest` for GitHub; plain `fetch` (undici) for Azure DevOps REST 7.x.
- **Processes:** `execa` for git and agent CLIs, confined to two sections.
- **Logging:** pino, with app-owned rotation (`pino-roll`) ([ADR-0017](0017-logging-correlation-and-activity.md)).
- **UI:** React with Vite, TanStack Query for server state, a virtualized list and diff view, semantic design tokens as CSS variables. No component framework lock-in.
- **Component library:** Storybook, with interaction, accessibility and visual tests ([ADR-0022](0022-mock-platforms-engine-and-storybook.md)).
- **Tests:** Vitest (unit, integration, benchmarks; fast-check for properties), Playwright (end to end and screenshots), a fixture platform server for recorded GitHub and ADO responses ([ADR-0018](0018-testing-by-section-and-ac-traceability.md)).
- **Checks:** ESLint, stylelint, dependency-cruiser, API Extractor.
- **Runner:** **PM2**, fork mode, apps `prdash-service` and `prdash-worker`, pinned as a local dependency and driven by the `prdash` launcher; `prdash run` works without it ([ADR-0008](0008-process-model-and-job-queue.md), [ADR-0020](0020-packaging-upgrades-and-versioning.md)).
- **Packaging:** `npx prdash` / `npm i -g prdash`. A desktop shell (Tauri) later, if users want a tray icon and an app window.
- **Gate:** `npm run ci` = eslint, `tsc -b`, affected Vitest projects, `check:docs`, `check:skills`, `check:secrets`, `check:deps`, `check:sections`, `check:contracts`, `check:ac`.

## Consequences

- One language for server, worker, UI and contracts removes a whole class of contract drift.
- Octokit, Fastify, React and Playwright are well known to coding agents.
- `better-sqlite3` is synchronous and fast; it needs a native build per platform, and the async ports keep its signature out of domain code.
- Node.js is a runtime dependency for users until a desktop shell exists.
- PM2 is AGPL-3.0; it ships unmodified as a dependency (owner to confirm).

## Alternatives considered

| Option | For | Against |
|---|---|---|
| Rust + Tauri from day one | Small binary, native shell, fast | Slower to build with, fewer API clients, harder for most contributors |
| Go + htmx | Single static binary, simple deploy | Rich diff and review UI is harder; two languages for UI behaviour |
| Electron | Desktop from day one | Heavy, and a desktop window isn't needed to prove the queue |
| .NET + Blazor | Fits Azure DevOps shops | Less agent familiarity, heavier local footprint |
| zod instead of TypeBox | Popular | No native JSON Schema for Fastify validation and pack files |
| `azure-devops-node-api` | Official | Heavy; most endpoints unneeded; `fetch` is enough |
| systemd/launchd instead of PM2 | No dependency | Per-OS config; the owner chose PM2 |

## What the owner needs to decide

Accept this. Everything in M0 after "scaffold the repo" (#18) waits on it.
