---
name: prdash-ui
description: Use when building or changing a view, panel, keyboard shortcut, the Focus cards, the queue table, the action column, Settings screens or the diff viewer in pr-review-dash.
---

# UI rules

- **The walkthrough is the reference** for layout and behaviour: [docs/learn/review-queue.html](../../docs/learn/review-queue.html). The spec wins where they differ. When you change behaviour, update the walkthrough too: it doubles as the onboarding tool, and [docs/onboarding.md](../../docs/onboarding.md) links into it.
- **Foundations first** (README): Approve unlocks only after every file is viewed; no Approve on Focus cards; every public action confirms who sees it; never show "AI clean"; always show the AI state.
- **Top nav:** a logo mark, then Focus, Full queue and Team health; at the right one status control, search, the theme selector and the Settings gear. No product name or sample-data label in the bar. Settings and admin never live in the action column or a page header.
- **Dense, not wordy** (constitution VIII): no explainer sentences on screen. Reasons and ownership are tags or icons (`codeowner`, requested, raised by auto-review, mention, team, stale, agent owner) with a tooltip and an accessible label; the full ranking breakdown is a popover on the score. Never print a reason that the active filter already implies. One icon set, inline SVG in `currentColor`, with a legend in the `?` overlay.
- **Action column:** actions first, then short status sections. Deep configuration belongs in Settings, linked with "Repo settings".
- **Open in GitHub / Azure DevOps ↗** on every PR surface ([F05](https://github.com/wdonaldson/pr-review-dash/issues/6)). Always opens a new tab.
- **Editors** (review, reply, line comment) are multi-line, resizable, keep unsent text across re-renders and restarts, and send with `⌘↵` / `Ctrl+↵`.
- **Keyboard:** every common action has a key, and the footer shows the keys for the current screen. Typing in a field never triggers a shortcut.
- **Both platforms:** use the platform's own word where it matters (Merge versus Complete, Labels versus Tags), and the neutral word elsewhere.
- **Performance:** virtualise lists over 100 rows and diffs over 500 lines. Re-render 500 queue rows in under 100 ms.
- **Accessibility:** colour is never the only signal (risk and urgency also show text). Contrast meets WCAG AA. Everything is reachable by keyboard.
- **Untrusted text:** render PR content as sanitised text or Markdown, never raw HTML.
- **Evidence:** every UI PR attaches screenshots taken from fixture data.
