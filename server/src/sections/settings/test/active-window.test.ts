import { describe, expect, it } from 'vitest';
import { activeMsBetween, describeWindow, isActive, nextChange, type Window } from '../domain/active-window.js';

// The time model (#152, AC-F00-5.x settings; owner decision 2026-12-16). Pure and fixed-clock: every instant below is
// UTC, written as the wall clock it means in the zone named beside it. Intl only, no date library.

const z = (iso: string): number => Date.parse(iso);
const ET = 'America/New_York';
const eastern: Window = { timeZone: ET, days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '06:00', end: '20:00' };

describe('the default active window: US Eastern, Mon-Fri 06:00-20:00', () => {
  it('opens at 06:00 and closes at 20:00 on a weekday (winter, EST = UTC-5)', () => {
    expect(isActive(z('2026-12-16T10:59:59Z'), eastern)).toBe(false); // Wed 05:59:59
    expect(isActive(z('2026-12-16T11:00:00Z'), eastern)).toBe(true); // Wed 06:00
    expect(isActive(z('2026-12-17T00:59:59Z'), eastern)).toBe(true); // Wed 19:59:59
    expect(isActive(z('2026-12-17T01:00:00Z'), eastern)).toBe(false); // Wed 20:00
  });

  it('follows summer time (EDT = UTC-4) with the same wall clock', () => {
    expect(isActive(z('2026-07-15T09:59:59Z'), eastern)).toBe(false); // Wed 05:59:59 EDT
    expect(isActive(z('2026-07-15T10:00:00Z'), eastern)).toBe(true); // Wed 06:00 EDT
    expect(isActive(z('2026-07-16T00:00:00Z'), eastern)).toBe(false); // Wed 20:00 EDT
  });

  it('is inactive all weekend and opens Monday 06:00', () => {
    expect(isActive(z('2026-12-19T17:00:00Z'), eastern)).toBe(false); // Sat noon
    expect(isActive(z('2026-12-20T17:00:00Z'), eastern)).toBe(false); // Sun noon
    expect(nextChange(z('2026-12-19T17:00:00Z'), eastern)).toEqual({ at: z('2026-12-21T11:00:00Z'), becomes: 'active' }); // Mon 06:00
  });

  it('says when it closes and when it opens next', () => {
    expect(nextChange(z('2026-12-16T15:00:00Z'), eastern)).toEqual({ at: z('2026-12-17T01:00:00Z'), becomes: 'inactive' }); // Wed 10:00 -> 20:00
    expect(nextChange(z('2026-12-17T01:00:00Z'), eastern)).toEqual({ at: z('2026-12-17T11:00:00Z'), becomes: 'active' }); // Wed 20:00 -> Thu 06:00
    expect(nextChange(z('2026-12-19T01:00:00Z'), eastern)).toEqual({ at: z('2026-12-21T11:00:00Z'), becomes: 'active' }); // Fri 20:00 -> Mon 06:00
  });

  it('is exact at the boundary: now == opening is active and its next change is the close', () => {
    expect(nextChange(z('2026-12-16T11:00:00Z'), eastern)).toEqual({ at: z('2026-12-17T01:00:00Z'), becomes: 'inactive' });
  });
});

describe('daylight saving changes', () => {
  it('spring forward (Sun 2027-03-14): Friday close, then Monday opens at 06:00 EDT, one hour earlier in UTC', () => {
    expect(isActive(z('2027-03-13T00:59:59Z'), eastern)).toBe(true); // Fri 19:59:59 EST
    expect(isActive(z('2027-03-13T01:00:00Z'), eastern)).toBe(false); // Fri 20:00 EST
    expect(nextChange(z('2027-03-13T01:00:00Z'), eastern)).toEqual({ at: z('2027-03-15T10:00:00Z'), becomes: 'active' }); // Mon 06:00 EDT
  });

  it('fall back (Sun 2027-11-07): Monday opens at 06:00 EST, one hour later in UTC', () => {
    expect(nextChange(z('2027-11-06T01:00:00Z'), eastern)).toEqual({ at: z('2027-11-08T11:00:00Z'), becomes: 'active' }); // Fri 21:00 EDT -> Mon 06:00 EST
  });

  it('a window on the spring-forward day is two real hours long when it spans the gap', () => {
    const sunday: Window = { timeZone: ET, days: ['sun'], start: '01:00', end: '04:00' };
    expect(isActive(z('2027-03-14T05:59:59Z'), sunday)).toBe(false); // 00:59:59 EST
    expect(isActive(z('2027-03-14T06:00:00Z'), sunday)).toBe(true); // 01:00 EST
    expect(isActive(z('2027-03-14T07:59:59Z'), sunday)).toBe(true); // 03:59:59 EDT
    expect(isActive(z('2027-03-14T08:00:00Z'), sunday)).toBe(false); // 04:00 EDT
  });

  it('a start time inside the gap opens when the clock jumps over it (02:30 does not exist: 03:30 EDT)', () => {
    const gap: Window = { timeZone: ET, days: ['sun'], start: '02:30', end: '05:00' };
    expect(nextChange(z('2027-03-14T06:00:00Z'), gap)).toEqual({ at: z('2027-03-14T07:30:00Z'), becomes: 'active' });
  });

  it('a window on the fall-back day is longer in real time when it spans the repeated hour', () => {
    const sunday: Window = { timeZone: ET, days: ['sun'], start: '00:30', end: '03:00' };
    expect(isActive(z('2027-11-07T04:29:59Z'), sunday)).toBe(false); // 00:29:59 EDT
    expect(isActive(z('2027-11-07T04:30:00Z'), sunday)).toBe(true); // 00:30 EDT
    expect(isActive(z('2027-11-07T07:59:59Z'), sunday)).toBe(true); // 02:59:59 EST
    expect(isActive(z('2027-11-07T08:00:00Z'), sunday)).toBe(false); // 03:00 EST
  });

  it('a start time in the repeated hour opens at its first occurrence (01:30 EDT)', () => {
    const repeated: Window = { timeZone: ET, days: ['sun'], start: '01:30', end: '05:00' };
    expect(nextChange(z('2027-11-07T04:00:00Z'), repeated)).toEqual({ at: z('2027-11-07T05:30:00Z'), becomes: 'active' });
  });
});

describe('a window that crosses midnight', () => {
  const night: Window = { timeZone: ET, days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '22:00', end: '06:00' };

  it('belongs to the day it opens on: Friday 22:00 opens a window that runs into Saturday morning', () => {
    expect(isActive(z('2026-12-19T02:59:59Z'), night)).toBe(false); // Fri 21:59:59
    expect(isActive(z('2026-12-19T03:00:00Z'), night)).toBe(true); // Fri 22:00
  });

  it('is active Friday 23:00 and Saturday 03:00, closes Saturday 06:00, and not Sunday night', () => {
    expect(isActive(z('2026-12-19T04:00:00Z'), night)).toBe(true); // Fri 23:00
    expect(isActive(z('2026-12-19T08:00:00Z'), night)).toBe(true); // Sat 03:00
    expect(isActive(z('2026-12-19T11:00:00Z'), night)).toBe(false); // Sat 06:00
    expect(isActive(z('2026-12-21T04:00:00Z'), night)).toBe(false); // Sun 23:00 (Sunday is not a day)
    expect(isActive(z('2026-12-21T08:00:00Z'), night)).toBe(false); // Mon 03:00 (opened by Sunday: no)
  });

  it('reports the close in the morning and the next open in the evening', () => {
    expect(nextChange(z('2026-12-19T04:00:00Z'), night)).toEqual({ at: z('2026-12-19T11:00:00Z'), becomes: 'inactive' });
    expect(nextChange(z('2026-12-19T11:00:00Z'), night)).toEqual({ at: z('2026-12-22T03:00:00Z'), becomes: 'active' }); // Mon 22:00
  });

  it('closes at 06:00 on the morning after it opened', () => {
    expect(nextChange(z('2026-12-16T08:00:00Z'), night)).toEqual({ at: z('2026-12-16T11:00:00Z'), becomes: 'inactive' }); // Wed 03:00 -> 06:00
  });
});

describe('another zone, and edge cases', () => {
  const kolkata: Window = { timeZone: 'Asia/Kolkata', days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '09:00', end: '18:00' };

  it('a repo in a different zone has its own wall clock (UTC+5:30, no DST)', () => {
    expect(isActive(z('2026-12-16T03:29:59Z'), kolkata)).toBe(false); // 08:59:59 IST
    expect(isActive(z('2026-12-16T03:30:00Z'), kolkata)).toBe(true); // 09:00 IST
    expect(isActive(z('2026-12-16T12:30:00Z'), kolkata)).toBe(false); // 18:00 IST
    // 02:00Z Mon 2026-12-21 is 07:30 IST: Sunday evening in New York, but a Monday in India.
    expect(isActive(z('2026-12-21T04:00:00Z'), kolkata)).toBe(true); // Mon 09:30 IST
    expect(isActive(z('2026-12-21T04:00:00Z'), eastern)).toBe(false); // Sun 23:00 ET
  });

  it('the day of the week is the local one, not UTC: Friday evening in New York is already Saturday UTC', () => {
    expect(isActive(z('2026-12-19T00:30:00Z'), eastern)).toBe(true); // Fri 19:30 EST
  });

  it('skips a holiday date: no window opens that day', () => {
    const withHoliday: Window = { ...eastern, holidays: ['2026-12-25'] };
    expect(isActive(z('2026-12-25T17:00:00Z'), eastern)).toBe(true);
    expect(isActive(z('2026-12-25T17:00:00Z'), withHoliday)).toBe(false);
    expect(nextChange(z('2026-12-24T15:00:00Z'), withHoliday)).toEqual({ at: z('2026-12-25T01:00:00Z'), becomes: 'inactive' });
    expect(nextChange(z('2026-12-25T01:00:00Z'), withHoliday)).toEqual({ at: z('2026-12-28T11:00:00Z'), becomes: 'active' }); // Mon
  });

  it('no days: never active and never changes', () => {
    const none: Window = { ...eastern, days: [] };
    expect(isActive(z('2026-12-16T15:00:00Z'), none)).toBe(false);
    expect(nextChange(z('2026-12-16T15:00:00Z'), none)).toBeUndefined();
  });

  it('00:00-24:00 every day is always on and never changes', () => {
    const always: Window = { timeZone: ET, days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], start: '00:00', end: '24:00' };
    expect(isActive(z('2026-12-19T05:00:00Z'), always)).toBe(true);
    expect(nextChange(z('2026-12-19T05:00:00Z'), always)).toBeUndefined();
  });

  it('start equal to end is an empty window', () => {
    expect(isActive(z('2026-12-16T15:00:00Z'), { ...eastern, start: '09:00', end: '09:00' })).toBe(false);
  });

  it('a window of one day a week finds the next opening a week away', () => {
    const monday: Window = { timeZone: ET, days: ['mon'], start: '06:00', end: '07:00' };
    expect(nextChange(z('2026-12-21T12:00:00Z'), monday)).toEqual({ at: z('2026-12-28T11:00:00Z'), becomes: 'active' });
  });
});

describe('describeWindow: what Settings shows', () => {
  it('says active until 20:00 ET, or paused until 06:00 ET', () => {
    expect(describeWindow(z('2026-12-16T15:00:00Z'), eastern)).toBe('active until 20:00 ET');
    expect(describeWindow(z('2026-12-17T08:00:00Z'), eastern)).toBe('paused until 06:00 ET'); // Thu 03:00
    expect(describeWindow(z('2026-12-17T01:30:00Z'), eastern)).toBe('paused until Thu 06:00 ET'); // Wed 20:30
    expect(describeWindow(z('2026-07-15T15:00:00Z'), eastern)).toBe('active until 20:00 ET');
  });

  it('names the day when the next change is not today', () => {
    expect(describeWindow(z('2026-12-19T17:00:00Z'), eastern)).toBe('paused until Mon 06:00 ET');
  });

  it('says so when it never changes', () => {
    expect(describeWindow(z('2026-12-16T15:00:00Z'), { ...eastern, days: [] })).toBe('paused (no active days)');
  });
});

describe('time inside the window between two instants (business hours for F14, #147)', () => {
  const business: Window = { timeZone: ET, days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '09:00', end: '17:00' };
  const hours = (from: string, to: string, w: Window = business): number => activeMsBetween(z(from), z(to), w) / 3_600_000;

  it('is zero for an empty or backwards interval, and the whole interval inside one window', () => {
    expect(hours('2026-12-16T15:00:00Z', '2026-12-16T15:00:00Z')).toBe(0);
    expect(hours('2026-12-16T18:00:00Z', '2026-12-16T15:00:00Z')).toBe(0);
    expect(hours('2026-12-16T15:00:00Z', '2026-12-16T17:30:00Z')).toBe(2.5); // Wed 10:00-12:30 ET
  });

  it('counts only the open part: Wed 16:00 to Thu 10:00 is one hour on Wednesday and one on Thursday', () => {
    expect(hours('2026-12-16T21:00:00Z', '2026-12-17T15:00:00Z')).toBe(2); // Wed 16:00 ET -> Thu 10:00 ET
  });

  it('skips the weekend: Fri 16:00 to Mon 10:00 is two hours', () => {
    expect(hours('2026-12-18T21:00:00Z', '2026-12-21T15:00:00Z')).toBe(2);
  });

  it('counts a full working week as 40 hours, and nothing for a holiday', () => {
    expect(hours('2026-12-14T00:00:00Z', '2026-12-21T00:00:00Z')).toBe(40);
    expect(hours('2026-12-14T00:00:00Z', '2026-12-21T00:00:00Z', { ...business, holidays: ['2026-12-16'] })).toBe(32);
  });

  it('follows the zone across daylight saving: Mon-Fri 09:00-17:00 is 8 hours a day on both sides of the change', () => {
    // 2026-03-06 05:00Z is Fri 00:00 EST; 2026-03-10 04:00Z is Tue 00:00 EDT (summer time began Sun 8 Mar).
    expect(hours('2026-03-06T05:00:00Z', '2026-03-10T04:00:00Z')).toBe(16); // Fri and Mon
  });

  it('is zero with no working days', () => {
    expect(hours('2026-12-14T00:00:00Z', '2026-12-21T00:00:00Z', { ...business, days: [] })).toBe(0);
  });
});
