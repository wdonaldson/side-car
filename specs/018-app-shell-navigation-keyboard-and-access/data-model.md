# Data Model: F18 App shell

**Spec**: [spec.md](spec.md) · **Plan**: [plan.md](plan.md)

The shell has **no server table and no API route of its own**. Everything below is client state in the browser, owned by the `shell` section (`web/src/shell`). Nothing here is a secret, and nothing here is sent anywhere.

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
