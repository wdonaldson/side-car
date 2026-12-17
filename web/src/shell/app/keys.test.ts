import { describe, expect, it } from 'vitest';
import { keyAction, type KeyContext, type KeyEvent } from './keys.js';

const key = (k: string, extra: Partial<KeyEvent> = {}): KeyEvent => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, defaultPrevented: false, ...extra });
const page: KeyContext = { target: { interactive: false, textField: false, search: false, inLayer: false }, layerOpen: false, canGoBack: false, searchHasText: false };
const on = (t: Partial<KeyContext['target']>, rest: Partial<KeyContext> = {}): KeyContext => ({ ...page, ...rest, target: { ...page.target, ...t } });

describe('shell keys @AC-F18-2.1 @AC-F18-2.4', () => {
  it('/ and ? act on the page, and only there', () => {
    expect(keyAction(key('/'), page)).toBe('focus-search');
    expect(keyAction(key('?'), page)).toBe('shortcuts');
    expect(keyAction(key('/'), on({ interactive: true }))).toBeNull();
    expect(keyAction(key('?'), on({ interactive: true, textField: true }))).toBeNull();
  });

  it('Enter is never a shortcut: it belongs to the focused element', () => {
    expect(keyAction(key('Enter'), page)).toBeNull();
    expect(keyAction(key('Enter'), on({ interactive: true }))).toBeNull();
  });

  it('ignores keys with a modifier, keys already handled, and anything while a sheet is open', () => {
    expect(keyAction(key('/', { ctrlKey: true }), page)).toBeNull();
    expect(keyAction(key('/', { metaKey: true }), page)).toBeNull();
    expect(keyAction(key('/', { defaultPrevented: true }), page)).toBeNull();
    expect(keyAction(key('Escape'), { ...page, layerOpen: true, canGoBack: true })).toBeNull();
  });

  it('Esc closes the innermost thing first: a menu or dialog, then the search text, then the field, then goes Back', () => {
    expect(keyAction(key('Escape'), on({ inLayer: true, interactive: true }, { canGoBack: true }))).toBeNull();
    expect(keyAction(key('Escape'), on({ search: true, textField: true, interactive: true }, { canGoBack: true, searchHasText: true }))).toBe('clear-search');
    expect(keyAction(key('Escape'), on({ search: true, textField: true, interactive: true }, { canGoBack: true }))).toBe('blur');
    expect(keyAction(key('Escape'), on({ textField: true, interactive: true }, { canGoBack: true }))).toBe('blur');
    expect(keyAction(key('Escape'), on({ interactive: true }, { canGoBack: true }))).toBe('back');
    expect(keyAction(key('Escape'), { ...page, canGoBack: true })).toBe('back');
  });

  it('Esc does nothing on a home screen', () => {
    expect(keyAction(key('Escape'), page)).toBeNull();
  });

  it('Esc goes to an open composer before anything outside it, even from inside its text box @AC-F18-2.4', () => {
    expect(keyAction(key('Escape'), on({ textField: true, interactive: true }, { composerOpen: true, canGoBack: true }))).toBe('layer');
    expect(keyAction(key('Escape'), { ...page, composerOpen: true, canGoBack: true })).toBe('layer');
    // A dialog or menu above the composer closes itself first.
    expect(keyAction(key('Escape'), on({ inLayer: true, interactive: true }, { composerOpen: true }))).toBeNull();
    expect(keyAction(key('Escape'), { ...page, layerOpen: true, composerOpen: true })).toBeNull();
  });

  it('Esc never clears a multi-selection without saying so (FR-002)', () => {
    expect(keyAction(key('Escape'), { ...page, selection: { count: 3, warned: false } })).toBe('warn-selection');
    expect(keyAction(key('Escape'), { ...page, selection: { count: 3, warned: true } })).toBe('clear-selection');
    // One item selected is not a multi-selection: Esc goes on to Back.
    expect(keyAction(key('Escape'), { ...page, canGoBack: true, selection: { count: 1, warned: false } })).toBe('back');
  });

  it('the ladder runs in order: composer, then search text, then field, then the selection, then Back', () => {
    const everything = on({ search: true, textField: true, interactive: true }, { composerOpen: true, canGoBack: true, searchHasText: true, selection: { count: 2, warned: false } });
    expect(keyAction(key('Escape'), everything)).toBe('layer');
    expect(keyAction(key('Escape'), { ...everything, composerOpen: false })).toBe('clear-search');
    expect(keyAction(key('Escape'), { ...everything, composerOpen: false, searchHasText: false })).toBe('blur');
    expect(keyAction(key('Escape'), { ...page, canGoBack: true, selection: { count: 2, warned: false } })).toBe('warn-selection');
  });
});
