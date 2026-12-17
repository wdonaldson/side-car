import { useMemo, useSyncExternalStore } from 'react';
import type { Tab } from './routes.js';

/**
 * The one shortcut table (F18 D3): every key the app answers to, as `{ screen, keys, label, available }`. It feeds the
 * `?` list and the footer hints, so what the app does and what it says it does cannot drift apart. The shell owns the
 * rows that work everywhere; a screen adds its own rows while it is mounted (`useShortcuts`).
 */
export type ShortcutScreen = 'everywhere' | Tab;

export interface ShortcutRow {
  /** `everywhere`, or the one screen the key works on. */
  screen: ShortcutScreen;
  /** As typed, for the `<kbd>` ("/", "Shift+Tab", "J then K"). */
  keys: string;
  /** What it does, in the user's words. */
  label: string;
  /** False while the key does nothing (no PR selected): the row is then left out of the list and the hints. */
  available: boolean;
  /** Also shown in the footer hints (a few keys the screen is used with). */
  hint?: boolean;
  /** Why the key does nothing yet ("arrives with reviewing"). It is still listed, shown disabled with the reason, and the screen ignores it. */
  disabled?: string;
}

export const BUILT_IN_SHORTCUTS: readonly ShortcutRow[] = [
  { screen: 'everywhere', keys: '/', label: 'Search the queue', available: true, hint: true },
  { screen: 'everywhere', keys: '?', label: 'Show this list', available: true, hint: true },
  { screen: 'everywhere', keys: 'Tab and Shift+Tab', label: 'Move to the next and previous control', available: true },
  { screen: 'everywhere', keys: 'Enter', label: 'Activate the focused button or link', available: true },
  { screen: 'everywhere', keys: 'Esc', label: 'Close the innermost thing: a menu, a dialog, a comment box (asking first), the search text; then go back', available: true },
  { screen: 'health', keys: 'Esc', label: 'Go back to where you were', available: true },
  { screen: 'settings', keys: 'Esc', label: 'Go back to where you were', available: true },
  { screen: 'about', keys: 'Esc', label: 'Go back to where you were', available: true },
];

let added: readonly ShortcutRow[] = [];
const listeners = new Set<() => void>();

/** Adds a screen's rows; the returned function takes them away again. */
export function registerShortcuts(rows: readonly ShortcutRow[]): () => void {
  added = [...added, ...rows];
  listeners.forEach((l) => l());
  return () => {
    added = added.filter((r) => !rows.includes(r));
    listeners.forEach((l) => l());
  };
}

/** The rows screens have added. The same array until a screen adds or removes rows. */
export const registeredShortcuts = (): readonly ShortcutRow[] => added;

/** The rows to list on a screen: those for every screen first, then the screen's own, leaving out what is not available. */
export function shortcutRows(screen: Tab, extra: readonly ShortcutRow[] = added): ShortcutRow[] {
  const all = [...BUILT_IN_SHORTCUTS, ...extra].filter((r) => r.available);
  return [...all.filter((r) => r.screen === 'everywhere'), ...all.filter((r) => r.screen === screen)];
}

/** The few rows that also show in the footer. */
export const footerHints = (screen: Tab, extra: readonly ShortcutRow[] = added): ShortcutRow[] => shortcutRows(screen, extra).filter((r) => r.hint === true);

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};

/** The rows for a screen, kept current as screens come and go. */
export function useShortcutRows(screen: Tab): { rows: ShortcutRow[]; hints: ShortcutRow[] } {
  const extra = useSyncExternalStore(subscribe, registeredShortcuts, registeredShortcuts);
  return useMemo(() => ({ rows: shortcutRows(screen, extra), hints: footerHints(screen, extra) }), [screen, extra]);
}
