// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { applyTheme, readTheme, writeTheme, type ThemeStore } from './theme.js';

const memory = (): ThemeStore & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
};

describe('theme choice', () => {
  it('defaults to the system, and keeps only a valid choice', () => {
    const store = memory();
    expect(readTheme(store)).toBe('system');
    writeTheme(store, 'dark');
    expect(readTheme(store)).toBe('dark');
    store.data.set('prdash.theme', 'purple');
    expect(readTheme(store)).toBe('system');
    expect(readTheme(null)).toBe('system');
  });

  it('survives storage that throws', () => {
    const broken: ThemeStore = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readTheme(broken)).toBe('system');
    expect(() => writeTheme(broken, 'light')).not.toThrow();
  });

  it('forces light or dark with the attribute, and lets the system decide without it', () => {
    const root = document.createElement('html');
    applyTheme('dark', root);
    expect(root.dataset['theme']).toBe('dark');
    applyTheme('light', root);
    expect(root.dataset['theme']).toBe('light');
    applyTheme('system', root);
    expect(root.dataset['theme']).toBeUndefined();
  });
});
