import { describe, expect, it } from 'vitest';
import { clearWidths, readWidths, writeWidths, type WidthStore } from './split-storage.js';

function memory(initial: Record<string, string> = {}): WidthStore & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => data[k] ?? null,
    setItem: (k, v) => void (data[k] = v),
    removeItem: (k) => void Reflect.deleteProperty(data, k),
  };
}

describe('split width storage', () => {
  it('round-trips widths per layout', () => {
    const s = memory();
    writeWidths(s, 'queue', { left: 210, right: 380 });
    writeWidths(s, 'review', { left: 180, right: 420 });
    expect(readWidths(s, 'queue')).toEqual({ left: 210, right: 380 });
    expect(readWidths(s, 'review')).toEqual({ left: 180, right: 420 });
  });

  it('keeps a side the user never moved absent', () => {
    const s = memory();
    writeWidths(s, 'queue', { left: 210 });
    expect(readWidths(s, 'queue')).toEqual({ left: 210 });
  });

  it('returns null when nothing is stored', () => {
    expect(readWidths(memory(), 'queue')).toBeNull();
  });

  it.each(['not json', '{"left":"wide"}', '{"left":-5,"right":100}', '[1,2]', 'null', '{"left":1e999,"right":1}', '{}', '{"left":0}'])(
    'ignores a stored value that holds anything but positive finite widths: %s',
    (raw) => {
      expect(readWidths(memory({ 'prdash.cols.queue': raw }), 'queue')).toBeNull();
    },
  );

  it('clears one layout and leaves the others', () => {
    const s = memory();
    writeWidths(s, 'queue', { left: 210, right: 380 });
    writeWidths(s, 'review', { left: 180, right: 420 });
    clearWidths(s, 'queue');
    expect(readWidths(s, 'queue')).toBeNull();
    expect(readWidths(s, 'review')).not.toBeNull();
  });

  it('survives a store that throws (private mode, quota)', () => {
    const broken: WidthStore = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    expect(readWidths(broken, 'queue')).toBeNull();
    expect(() => writeWidths(broken, 'queue', { left: 1, right: 2 })).not.toThrow();
    expect(() => clearWidths(broken, 'queue')).not.toThrow();
  });

  it('works with no store at all', () => {
    expect(readWidths(null, 'queue')).toBeNull();
    expect(() => writeWidths(null, 'queue', { left: 1, right: 2 })).not.toThrow();
  });
});
