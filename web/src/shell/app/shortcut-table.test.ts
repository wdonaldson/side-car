import { afterEach, describe, expect, it } from 'vitest';
import { BUILT_IN_SHORTCUTS, footerHints, registerShortcuts, registeredShortcuts, shortcutRows, type ShortcutRow } from './shortcut-table.js';

const approve: ShortcutRow = { screen: 'queue', keys: 'A', label: 'Approve the selected PR', available: true, hint: true };
const cleanups: Array<() => void> = [];
const add = (...rows: ShortcutRow[]) => cleanups.push(registerShortcuts(rows));
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

describe('shortcut table (AC-F18-2.1)', () => {
  it('has the shell rows for every screen, each with keys and a label', () => {
    expect(BUILT_IN_SHORTCUTS.length).toBeGreaterThan(3);
    for (const row of BUILT_IN_SHORTCUTS) {
      expect(row.keys).not.toBe('');
      expect(row.label).not.toBe('');
    }
    expect(shortcutRows('queue').map((r) => r.keys)).toEqual(expect.arrayContaining(['/', '?', 'Esc']));
  });

  it('puts the rows for every screen first, then the rows of the current screen', () => {
    add(approve);
    const rows = shortcutRows('queue');
    expect(rows.at(-1)).toEqual(approve);
    expect(rows.findIndex((r) => r.screen === 'everywhere')).toBe(0);
    expect(shortcutRows('focus').some((r) => r.keys === 'A')).toBe(false);
  });

  it('lets a screen add rows and takes them away when it unmounts', () => {
    const remove = registerShortcuts([approve]);
    expect(registeredShortcuts()).toContainEqual(approve);
    remove();
    expect(registeredShortcuts()).not.toContainEqual(approve);
    expect(shortcutRows('queue').some((r) => r.keys === 'A')).toBe(false);
  });

  it('leaves out a row that is not available now, in the list and in the hints', () => {
    add({ ...approve, available: false });
    expect(shortcutRows('queue').some((r) => r.keys === 'A')).toBe(false);
    expect(footerHints('queue').some((r) => r.keys === 'A')).toBe(false);
  });

  it('shows in the footer only the rows that ask for a hint', () => {
    add(approve, { screen: 'queue', keys: 'J', label: 'Next PR', available: true });
    const hints = footerHints('queue').map((r) => r.keys);
    expect(hints).toContain('A');
    expect(hints).not.toContain('J');
    expect(hints).toContain('?');
  });

  it('keeps the same list object until a screen registers or removes rows', () => {
    const before = registeredShortcuts();
    expect(registeredShortcuts()).toBe(before);
    add(approve);
    expect(registeredShortcuts()).not.toBe(before);
  });
});
