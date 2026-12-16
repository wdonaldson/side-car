import { describe, expect, it } from 'vitest';
import { createUlids } from '../domain/ulid.js';

describe('ulid', () => {
  const fixed = (byte: number) => (n: number) => new Uint8Array(n).fill(byte);

  it('makes 26-character Crockford base32 ids that encode the time', () => {
    const ulid = createUlids({ now: () => 0, random: fixed(0) })();
    expect(ulid).toBe('00000000000000000000000000');
    const later = createUlids({ now: () => Date.parse('2026-03-02T10:00:00Z'), random: fixed(255) })();
    expect(later).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(later.slice(10)).toBe('ZZZZZZZZZZZZZZZZ');
  });

  it('sorts by time, and stays increasing within one millisecond', () => {
    let t = 1000;
    const next = createUlids({ now: () => t, random: fixed(7) });
    const a = next();
    const b = next();
    t = 1001;
    const c = next();
    expect([a, b, c]).toEqual([a, b, c].slice().sort());
    expect(new Set([a, b, c]).size).toBe(3);
  });

  it('is unique across many ids with real randomness', () => {
    const next = createUlids({ now: () => Date.now() });
    expect(new Set(Array.from({ length: 2000 }, () => next())).size).toBe(2000);
  });
});
