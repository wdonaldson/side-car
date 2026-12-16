import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BENCHMARKS, bandFor, benchmarkFor } from '../index.js';

// The reference bands in code are the ones in docs/research/review-benchmarks.md section 1 (LinearB 2026, p75, wall-clock).

const DOC = readFileSync(new URL('../../../../../docs/research/review-benchmarks.md', import.meta.url), 'utf8');
const ROWS: Record<string, string> = {
  pickup_h_wall: '| Pickup time (p75) |',
  review_h_wall: '| Review time (p75) |',
  approve_h_wall: '| Approve time (p75) |',
  merge_h_wall: '| Merge time (p75) |',
  size_lines: '| PR size (p75) |',
};
const numbers = (s: string): string[] => s.replace(/\([^)]*\)/g, '').match(/\d+/g) ?? [];

describe('the published bands', () => {
  it('match the table in the benchmarks doc, figure for figure', () => {
    for (const b of BENCHMARKS) {
      const row = DOC.split('\n').find((l) => l.startsWith(ROWS[b.metric] ?? '|NONE'));
      expect(row, b.metric).toBeDefined();
      const bands = (row as string).split('|')[3] as string; // the "Elite / Good / Typical / Needs focus" column
      expect(numbers(`${b.text.elite} / ${b.text.good} / ${b.text.fair} / ${b.text.needsFocus}`), b.metric).toEqual(numbers(bands));
      expect(b.source).toBe('LinearB 2026');
    }
  });

  it('puts a value in elite below the first bound, good below the second, fair up to the third, else needs focus', () => {
    const pickup = benchmarkFor('pickup_h_wall') as NonNullable<ReturnType<typeof benchmarkFor>>;
    const at = (v: number) => bandFor(pickup, v);
    expect([at(0.5), at(1), at(4.5), at(5), at(16), at(16.1)]).toEqual(['elite', 'good', 'good', 'fair', 'fair', 'needs_focus']);
    const size = benchmarkFor('size_lines') as NonNullable<ReturnType<typeof benchmarkFor>>;
    expect([99, 100, 155, 156, 228, 229].map((v) => bandFor(size, v))).toEqual(['elite', 'good', 'good', 'fair', 'fair', 'needs_focus']);
  });
});
