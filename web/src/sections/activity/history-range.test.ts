import { describe, expect, it } from 'vitest';
import { closedRange, dayStart } from './history-range.js';

// F02 T037 (AC-F02-7.2, decision 15): History's date filter is a preset (7, 30 or 90 days) or a custom from and to range.
// A custom range is whole local days, both ends included, and "from" may not be after "to".

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 16, 10, 30).getTime();
const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();

describe('dayStart', () => {
  it('is the start of that local day', () => {
    expect(dayStart('2026-12-01')).toBe(at(2026, 12, 1));
  });

  it('refuses what is not a real date written as year-month-day', () => {
    for (const bad of ['', '2026-13-01', '2026-02-30', '2026-2-3', '12/01/2026', 'yesterday', '2026-12-01T10:00', '0000-00-00']) expect(dayStart(bad)).toBeUndefined();
  });
});

describe('closedRange: presets', () => {
  it('is no filter for "any time"', () => {
    expect(closedRange({ days: '', from: '', to: '' }, NOW)).toEqual({});
  });

  it('is the last 7, 30 or 90 days, as since', () => {
    for (const d of [7, 30, 90]) expect(closedRange({ days: String(d), from: '', to: '' }, NOW)).toEqual({ since: String(NOW - d * DAY) });
  });

  it('ignores a from and to left in the address next to a preset, and an unknown preset', () => {
    expect(closedRange({ days: '30', from: '2026-01-01', to: '2026-01-05' }, NOW)).toEqual({ since: String(NOW - 30 * DAY) });
    expect(closedRange({ days: '14', from: '', to: '' }, NOW)).toEqual({});
  });
});

describe('closedRange: custom range', () => {
  const range = (from: string, to: string) => closedRange({ days: 'range', from, to }, NOW);

  it('takes whole days: from the start of the first day to the end of the last, both included', () => {
    expect(range('2026-12-01', '2026-12-10')).toEqual({ since: String(at(2026, 12, 1)), until: String(at(2026, 12, 11)) });
  });

  it('is one day when from and to are the same', () => {
    expect(range('2026-12-05', '2026-12-05')).toEqual({ since: String(at(2026, 12, 5)), until: String(at(2026, 12, 6)) });
  });

  it('is open on the side that is left empty', () => {
    expect(range('2026-12-01', '')).toEqual({ since: String(at(2026, 12, 1)) });
    expect(range('', '2026-12-10')).toEqual({ until: String(at(2026, 12, 11)) });
    expect(range('', '')).toEqual({});
  });

  it('counts the day after the last day in calendar days, so a clock change does not drop or add an hour of it', () => {
    expect(range('2026-03-08', '2026-03-08')).toEqual({ since: String(at(2026, 3, 8)), until: String(at(2026, 3, 9)) });
    expect(range('2026-11-01', '2026-11-01')).toEqual({ since: String(at(2026, 11, 1)), until: String(at(2026, 11, 2)) });
  });

  it('refuses a from that is after the to, naming it, and gives no range to ask for', () => {
    expect(range('2026-12-10', '2026-12-01')).toEqual({ error: 'From is after To. Put the dates in order.' });
  });

  it('refuses a date that is not a date, naming which', () => {
    expect(range('2026-13-01', '2026-12-01')).toEqual({ error: 'From is not a date. Use a day like 2026-12-01.' });
    expect(range('2026-12-01', 'soon')).toEqual({ error: 'To is not a date. Use a day like 2026-12-01.' });
  });
});
