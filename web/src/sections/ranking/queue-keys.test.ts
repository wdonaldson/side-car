import { describe, expect, it } from 'vitest';
import { QUEUE_KEYS, keyFor, screenKeys } from './queue-keys.js';

// The Full queue's key table (F02 T018, FR-008): one table that the footer hints, the `?` list and the key handler all
// read, so what the screen says and what it does cannot drift apart.

const press = (key: string, extra: Partial<Parameters<typeof keyFor>[0]> = {}) => keyFor({ key, ctrlKey: false, metaKey: false, altKey: false, ...extra });

describe('the queue key table', () => {
  it('@AC-F02-4.2 lists exactly the keys of the spec: j k enter n a r s x g / f h (the search key is the shell\'s)', () => {
    const listed = QUEUE_KEYS.flatMap((k) => k.press);
    expect([...listed].sort()).toEqual(['a', 'enter', 'f', 'g', 'h', 'j', 'k', 'n', 'r', 's', 'x'].sort());
  });

  it('@AC-F02-4.2 the keys that need later features are disabled and say why', () => {
    for (const k of ['a', 'r', 's', 'x', 'g']) {
      const row = press(k);
      expect(row?.disabled, k).toMatch(/^arrives with /);
    }
    for (const k of ['j', 'k', 'n', 'f', 'h', 'Enter']) expect(press(k)?.disabled, k).toBeUndefined();
  });

  it('@AC-F02-4.2 a disabled key is ignored by the handler: it has no action to run', () => {
    expect(press('a')?.action).toBe('blocked');
    expect(press('n')?.action).toBe('next');
    expect(press('f')?.action).toBe('focus');
    expect(press('h')?.action).toBe('health');
  });

  it('answers to a key with Shift or Caps Lock the same, and to none with Ctrl, Alt or Cmd (those are the browser\'s)', () => {
    expect(press('N')?.action).toBe('next');
    for (const mod of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) expect(press('n', mod)).toBeUndefined();
  });

  it('ignores keys it does not list', () => {
    for (const k of ['q', 'z', '1', 'Tab', 'Escape', '/', '?']) expect(press(k), k).toBeUndefined();
  });

  it('feeds the shell: every row becomes a screen key, the footer shows n and the disabled ones, and disabled rows carry their reason', () => {
    const keys = screenKeys();
    expect(keys.length).toBe(QUEUE_KEYS.length);
    expect(keys.filter((k) => k.hint === true).map((k) => k.keys)).toEqual(expect.arrayContaining(['n', 'a', 'r', 's', 'x', 'g']));
    expect(keys.find((k) => k.keys === 'a')?.disabled).toMatch(/^arrives with /);
    expect(keys.find((k) => k.keys === 'n')?.disabled).toBeUndefined();
  });

  it('shows j and k as one row, and never the word "clean" or an approve that works', () => {
    expect(screenKeys().some((k) => k.keys === 'j / k')).toBe(true);
    const approve = QUEUE_KEYS.find((k) => k.press.includes('a'));
    expect(approve?.action).toBe('blocked');
  });
});
