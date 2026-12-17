# 0023: The interface primitives are a web section, `ui`

- Status: **Accepted** (product owner, 2026-12-16)
- Date: 2026-12-16
- Deciders: product owner
- Amends [ADR-0007](0007-sections-and-dependency-rule.md)

## Context

[Decision 13 of F02](../../specs/002-full-queue-and-ranking/spec.md) puts each screen in its section's web folder (`web/src/sections/<section>`), and the shell registers it. The dependency rule (ADR-0007, rule 5) lets a web section import only `@prdash/shared`. The primitives every screen is built from (`Button`, `Tag`, `Tooltip`, `Popover`, `Menu`, `Sheet`, `ConfirmDialog`, `CardList`, `SplitView`, the states and the icons) lived in `web/src/shell/`, which a section may not import. The one web section so far, `sync`, wrote its own markup. The Full queue (F02), Focus (F03), the review (F05, F06) and conversations (F07) cannot be written that way: they would copy the primitives, or break the rule.

## Decision

- The primitives move, with their stories and unit tests and no behaviour change, to **`web/src/ui`**, a web section owned by F00 (the component library, #148). Its public surface is `web/src/ui/index.ts`.
- `ui` imports nothing from the shell, the theme or any section. It takes colours, spacing and type from the theme's CSS custom properties only; the tokens stay in `web/src/theme` (F16).
- Sections and the shell import `ui` through its `index.ts`. A section may list `ui` in `dependsOn` only if it has a web folder; the sections that will have screens do: `activity` (History, F02 T038), `ranking`, `focus`, `review`, `conversations` and `shell`.
- `scripts/check-sections.ts` allows that one edge (a section with a web folder depending on the web library `ui`). `scripts/gen-depcruise.ts` gains `server-never-imports-web`, so listing `ui` in a section's `dependsOn` never lets its server code import web code.
- The frame (`AppFrame`, `Shell`, the places, the keyboard model, the Esc ladder, `useDraft`, `Toast`) and the dev harness stay in `shell`.

## Consequences

- F02, F03, F05 and F07 can build their screens on the same primitives, in their own folders, as the PO decided.
- A new primitive has one home and one proof place (its stories, plus the e2e specs of the dev harness, which still live in `e2e/shell`).
- `ui` has no `e2e/ui` folder yet: the primitives are proved through the harness the shell serves, and through every screen that uses them.
- ADR-0007 keeps its other rules.

## Alternatives considered

| Option | Against |
|---|---|
| Let sections import `web/src/shell` primitives | A section would depend on the frame's folder, and the shell could never move code a section needs without breaking it |
| Pass the primitives to screens through `ScreenProps` | Awkward to type, and a screen's styles would still depend on the shell's global class names |
| Build the screens in the shell | Reverses decision 13, and makes the shell grow with every feature |
