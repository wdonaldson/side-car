/**
 * The keyboard model of the shell (AC-F18-2.1, 2.4): a single-key shortcut acts only when focus is not on something
 * that has keys of its own; Enter belongs to the focused element and is never a shortcut; Esc closes the innermost
 * thing first and goes Back last: a menu or dialog (which close themselves), then a composer, the search text, a text
 * field, a multi-selection (said first, cleared on the second press), then Back. This file decides; the shell does.
 */
export const INTERACTIVE =
  'input, textarea, select, button, a[href], summary, [contenteditable], [role="textbox"], [role="combobox"], [role="menuitem"], [role="option"], [role="switch"], [role="tab"]';

export interface Target {
  /** A control, link or field: it has its own keys. */
  interactive: boolean;
  /** A field the user types into. */
  textField: boolean;
  /** The search box. */
  search: boolean;
  /** Inside a dialog, menu or popover, which close themselves. */
  inLayer: boolean;
}

export function describeTarget(el: EventTarget | null): Target {
  if (!(el instanceof Element) || el === document.body || el === document.documentElement) return { interactive: false, textField: false, search: false, inLayer: false };
  const textField = el.matches('input:not([type="checkbox"]):not([type="radio"]):not([type="button"]), textarea, [contenteditable], [role="textbox"]');
  return {
    interactive: el.closest(INTERACTIVE) !== null,
    textField,
    search: el.matches('[data-app-search]'),
    inLayer: el.closest('[role="dialog"], [role="menu"]') !== null,
  };
}

export interface KeyEvent {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
}

export interface KeyContext {
  target: Target;
  /** A sheet or dialog of the shell is open (it handles its own Esc). */
  layerOpen: boolean;
  /** The screen shows "← Back". */
  canGoBack: boolean;
  /** The search box holds text. */
  searchHasText: boolean;
  /** A composer is open (a layer registered with `useEscLayer`); it closes itself, asking before it discards text. */
  composerOpen?: boolean;
  /** How many things a screen has selected, and whether Esc has already said what it would do. */
  selection?: { count: number; warned: boolean };
}

export type KeyAction = 'focus-search' | 'shortcuts' | 'clear-search' | 'blur' | 'back' | 'layer' | 'warn-selection' | 'clear-selection' | null;

export function keyAction(e: KeyEvent, ctx: KeyContext): KeyAction {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || ctx.layerOpen) return null;
  if (e.key === 'Escape') {
    if (ctx.target.inLayer) return null;
    if (ctx.composerOpen === true) return 'layer';
    if (ctx.target.search) return ctx.searchHasText ? 'clear-search' : 'blur';
    if (ctx.target.textField) return 'blur';
    if (ctx.selection !== undefined && ctx.selection.count > 1) return ctx.selection.warned ? 'clear-selection' : 'warn-selection';
    return ctx.canGoBack ? 'back' : null;
  }
  if (ctx.target.interactive) return null;
  if (e.key === '/') return 'focus-search';
  if (e.key === '?') return 'shortcuts';
  return null;
}
