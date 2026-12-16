# 0001: Tech stack

- Status: **Proposed, needs the owner's decision**
- Date: 2026-12-16
- Deciders: owner

## Context

The app is a local service plus a web UI ([ADR-0002](0002-local-first-sqlite.md)). It calls the GitHub and Azure DevOps APIs, runs git and agent CLIs as child processes, stores data in SQLite, and renders large diffs fast. It will mostly be built by coding agents, so mainstream tools with strong typing, fast tests and plenty of examples matter more than raw performance.

## Decision (proposed)

- **Language:** TypeScript (strict) everywhere, as one npm workspace with `server/`, `web/` and `shared/`.
- **Service:** Node.js 22 LTS, Fastify for HTTP and WebSocket, `better-sqlite3` with plain SQL migrations, `@octokit/graphql` and `@octokit/rest` for GitHub, `azure-devops-node-api` or plain `fetch` for Azure DevOps, `execa` for git and agent processes, `keytar` or the OS CLI for the keychain.
- **UI:** React with Vite, TanStack Query for server state, and a virtualized diff view (virtualized lists plus a lightweight syntax highlighter). No component framework lock-in; plain CSS variables as in the prototype.
- **Tests:** Vitest (unit and integration), Playwright (end to end, and screenshots for PR evidence), connector contract tests against recorded fixtures.
- **Packaging:** `npx prdash` first. A desktop shell (Tauri) later, if users want a tray icon and an app window.
- **Gate:** `npm run ci` = eslint, `tsc --noEmit`, vitest, `check:docs`, `check:skills`, `check:secrets`.

## Consequences

- One language for server, UI and shared types removes a whole class of contract drift.
- Octokit, and the Azure DevOps samples, are well known to coding agents.
- `better-sqlite3` is synchronous and fast, which suits a single-user local service; it needs a native build per platform.
- Node.js is a runtime dependency for users until a desktop shell exists.

## Alternatives considered

| Option | For | Against |
|---|---|---|
| Rust + Tauri from day one | Small binary, native shell, fast | Slower to build with, fewer API clients, harder for most contributors |
| Go + htmx | Single static binary, simple deploy | Rich diff and review UI is harder; two languages for UI behaviour |
| Electron | Desktop from day one | Heavy, and a desktop window isn't needed to prove the queue |
| .NET + Blazor | Fits Azure DevOps shops | Less agent familiarity, heavier local footprint |

## What the owner needs to decide

Accept this, or pick another row. Everything in M0 after "scaffold the repo" waits on it.
