# Data Model: F18 App shell

**Spec**: [spec.md](spec.md) · **Plan**: [plan.md](plan.md)

The shell has **no server table of its own**. Everything below is client state in the browser, owned by the `shell` section (`web/src/shell`). Nothing here is a secret, and nothing here is sent anywhere. User story 8 adds two things the shell reads, not stores: the data state and the sample-data choice (the last two sections), and changes the session cookie's name.

## The place and its address

A place is a tab plus ordered parameters. Its address is the URL hash in the deep-link vocabulary of `docs/learn/README.md`: `#tab=queue&view=stale&q=billing&sel=<pr key>`.

| Part | Values | Notes |
|---|---|---|
| `tab` | `focus`, `queue`, `history`, `health`, `settings`, `about` | an unknown or missing tab opens Focus |
| parameters | any `key=value` the screen reads (`view`, `q`, `source`, `risk`, `sel`, `scope`, `stab`, ...) | empty values are dropped; the order is the screen's; two screens never share a key with different meanings |

Rules: the hash is the only place a screen's own state may live if it must survive a reload, a copied link or Back (selection, filters, view); navigation to a different place pushes a history entry; a change that only refines the current place (a filter, a selection beside the list on a wide layout) replaces the entry, so Back leaves the screen rather than undoing a keystroke. A modified click is left to the browser.

## Per-entry state, in memory

| State | Key | Lifetime | Used for |
|---|---|---|---|
| scroll position of the screen | the history entry | the session (lost on reload) | AC-F18-1.1: Back restores scroll |
| the entry the user came from | a counter in the history state | the session | "← Back to <place>" and "a screen opened from a link goes Back to Focus" |
| moves counter | in memory | the session | whether focus moves to the heading (a different place) or stays (a refinement) |

Scroll is deliberately not in the address (decision 4: tab, view, selection and filters in the address, scroll in memory per history entry; a reload loses scroll).

## Drafts (text a user has typed and not sent)

Held by the screen that owns the composer (F06, F07), not by the shell, in memory keyed by `(pr key, thread or file anchor)`, restored when the place is restored (AC-F18-1.2). The shell provides the rule (ask before discarding on Esc, AC-F18-2.4) and a small hook, `useDraft`, so each composer behaves the same. Drafts never reach the service until the user clicks to post (ADR-0004). Not built.

## Persisted per browser (localStorage)

| Key | Value | Notes |
|---|---|---|
| column widths per layout | `SplitView` `layoutId` (`queue`, `history`, `review`) to the left and right widths in px | clamped on read, kept per layout across reloads; Home or double-click clears (AC-F18-3.5) |
| theme | `light`, `dark` or `system` | applied as `data-theme` before first paint |

Nothing else is persisted by the shell. Clearing site data loses only these preferences.

## Shortcut table

One table of `{ screen, keys, label, available }` feeds the `?` list and the footer hints; each screen adds its own rows. Today: the "everywhere" rows and the Back row for Settings, Team health and About. F02 adds the queue's rows (task in the F02 plan).

## The data state (user story 8; read-only, nothing stored)

`GET /api/v1/data-state`, owned by `sync` (plan D13), computed on each read from the sources, their sync status, their credentials' state and the stored PR snapshots. It is a view, not a table, and carries no secret (a credential's state is a word, never a value).

| Field | Values | Notes |
|---|---|---|
| `phase` | `no-source`, `first-sync`, `problem`, `ready` | decided on the server in that order of precedence |
| `sources[]` | `sourceId`, `displayName`, `state` (the sync state), `reason?`, `resumeAt?`, `progress?` (`done`, `of`), `credential` (`ok`, `missing`, `refused`, `expired`, `unknown`) | `reason` is a short phrase, never text from a PR |
| `openPrs` | a number, or `null` | `null` is "unknown", never 0 |

A view adds its own server-side facts to its response (additive fields): `total` and `filteredOut` (Full queue, History), `openInSources` (Focus), `historyDays` and `neededDays` (Team health). The shared component chooses the state from the two; no screen reads the length of its own list for it.

## The sample-data choice (client) and the sample world (server)

| What | Where | Lifetime |
|---|---|---|
| "sample data is on" | the browser tab's session storage, one key (D18; not in the address) | the tab; ends when the user leaves, when a source exists, or on a 409 `sample-ended` |
| the sample world | an in-memory SQLite database inside the service, seeded from `packs/sample-pack.json` with its times moved to now | built on the first sample request, dropped after ten idle minutes; never a file, never the data folder |
| the sample pack | the committed JSON (made-up PRs from the mock scenarios, timestamps as offsets) | rebuilt by `npm run build:sample` (`server/src/bin/build-sample-pack.ts`), checked by `check:sample` |

Sample requests go to `/sample/api/v1/…` (GET only; anything else is 409) through a second API client with `baseUrl: '/sample'`; Settings, Sources, Credentials, About and the data-state read always use the real client (plan D15).

## The session cookie

Named `prdash_token_<port>` (was `prdash_token`), HttpOnly, SameSite=Strict, path `/`, set by the launch guard from the port the service listens on; two services on one host no longer overwrite each other's cookie (AC-F18-8.15). Nothing in the browser reads it.
