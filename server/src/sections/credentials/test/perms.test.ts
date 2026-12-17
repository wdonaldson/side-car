import { describe, expect, it } from 'vitest';
import { modeText, permsFinding } from '../domain/perms.js';

// F12 T019 (AC-F12-4.1): which file modes are a warning, and what they are called.
describe('permsFinding @AC-F12-4.1', () => {
  it.each([
    [0o600, undefined],
    [0o400, undefined],
    [0o700, undefined],
    [0o640, { warning: 'group-readable', mode: '0640' }],
    [0o660, { warning: 'group-readable', mode: '0660' }],
    [0o620, { warning: 'group-readable', mode: '0620' }],
    [0o644, { warning: 'world-readable', mode: '0644' }],
    [0o604, { warning: 'world-readable', mode: '0604' }],
    [0o777, { warning: 'world-readable', mode: '0777' }],
  ])('mode %o', (mode, expected) => {
    expect(permsFinding(mode, 'linux')).toEqual(expected);
  });
  it('says nothing where there is no mode to read: no stat answer, or a platform without modes', () => {
    expect(permsFinding(undefined, 'linux')).toBeUndefined();
    expect(permsFinding(0o777, 'win32')).toBeUndefined();
  });
  it('names only the permission bits, as chmod writes them', () => {
    expect(modeText(0o100644)).toBe('0644');
    expect(modeText(0o40755)).toBe('0755');
    expect(modeText(0o7)).toBe('0007');
  });
});
