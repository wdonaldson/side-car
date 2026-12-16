import { describe, expect, it } from 'vitest';
import { err, ok } from '../src/index.js';

describe('Result', () => {
  it('wraps a value', () => {
    expect(ok(3)).toEqual({ ok: true, value: 3 });
  });
  it('wraps an error', () => {
    const e = new Error('no');
    expect(err(e)).toEqual({ ok: false, error: e });
  });
});
