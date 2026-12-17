import { describe, expect, it } from 'vitest';
import { nextIndex } from './card-nav.js';

describe('nextIndex', () => {
  it('j and ArrowDown move to the next card, k and ArrowUp to the previous', () => {
    expect(nextIndex(5, 1, 'j')).toBe(2);
    expect(nextIndex(5, 1, 'ArrowDown')).toBe(2);
    expect(nextIndex(5, 1, 'k')).toBe(0);
    expect(nextIndex(5, 1, 'ArrowUp')).toBe(0);
  });

  it('stops at the ends instead of wrapping', () => {
    expect(nextIndex(5, 4, 'j')).toBe(4);
    expect(nextIndex(5, 0, 'k')).toBe(0);
  });

  it('Home and End jump to the first and last card', () => {
    expect(nextIndex(5, 2, 'Home')).toBe(0);
    expect(nextIndex(5, 2, 'End')).toBe(4);
  });

  it('with nothing selected, a forward key lands on the first card and a backward key on the last', () => {
    expect(nextIndex(5, -1, 'j')).toBe(0);
    expect(nextIndex(5, -1, 'k')).toBe(4);
  });

  it('is null for other keys and for an empty list', () => {
    expect(nextIndex(5, 1, 'x')).toBeNull();
    expect(nextIndex(0, -1, 'j')).toBeNull();
  });
});
