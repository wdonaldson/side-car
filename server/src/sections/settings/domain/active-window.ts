// A weekly window in a time zone, and the two questions the worker and the Settings screen ask of it: is it open now,
// and when does that next change. Pure: a fixed `now` in, an answer out. Intl only, no date library (#152).
//
// A window opens on a listed day at `start` and closes at `end` on the same wall clock, the next day when `end` is not
// after `start` (22:00-06:00). It belongs to the day it opens on. `end` may be 24:00. `start == end` is an empty window.
// Wall clock times are turned into instants with the zone's own rules, so a window is shorter or longer on a daylight
// saving day: a time inside the spring-forward gap means the first instant after the gap, and a time in the repeated
// autumn hour means its first occurrence.

export type Day = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
export const DAYS: readonly Day[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export interface Window {
  /** IANA zone name, e.g. `America/New_York`. */
  timeZone: string;
  days: readonly Day[];
  /** `HH:MM`, 00:00 to 23:59. */
  start: string;
  /** `HH:MM`, 00:00 to 24:00. */
  end: string;
  /** `YYYY-MM-DD` dates (in the window's zone) on which no window opens. */
  holidays?: readonly string[];
}

export interface Change {
  at: number;
  becomes: 'active' | 'inactive';
}

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

interface Civil {
  y: number;
  m: number;
  d: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (f === undefined) {
    f = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The wall clock in `timeZone` at instant `t`, as if it were UTC: `Date.UTC(y, m-1, d, h, mi, s)`. */
function wallClockAsUtc(t: number, timeZone: string): number {
  const parts: Record<string, number> = {};
  for (const p of formatter(timeZone).formatToParts(t)) if (p.type !== 'literal') parts[p.type] = Number(p.value);
  return Date.UTC(parts['year'] ?? 1970, (parts['month'] ?? 1) - 1, parts['day'] ?? 1, parts['hour'] ?? 0, parts['minute'] ?? 0, parts['second'] ?? 0);
}

/** Offset of the zone from UTC at instant `t`, in ms (east is positive). */
const offsetAt = (t: number, timeZone: string): number => wallClockAsUtc(Math.floor(t / 1000) * 1000, timeZone) - Math.floor(t / 1000) * 1000;

function civilOf(t: number, timeZone: string): Civil {
  const w = new Date(wallClockAsUtc(t, timeZone));
  return { y: w.getUTCFullYear(), m: w.getUTCMonth() + 1, d: w.getUTCDate() };
}

const addDays = (c: Civil, n: number): Civil => {
  const w = new Date(Date.UTC(c.y, c.m - 1, c.d + n));
  return { y: w.getUTCFullYear(), m: w.getUTCMonth() + 1, d: w.getUTCDate() };
};

const iso = (c: Civil): string => `${String(c.y).padStart(4, '0')}-${String(c.m).padStart(2, '0')}-${String(c.d).padStart(2, '0')}`;
const dayOf = (c: Civil): Day => DAYS[(new Date(Date.UTC(c.y, c.m - 1, c.d)).getUTCDay() + 6) % 7] as Day;

function minutes(hhmm: string): number {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (m === null) throw new Error(`"${hhmm}" is not HH:MM`);
  return Number(m[1]) * 60 + Number(m[2]);
}

/** The instant at which the wall clock in `timeZone` reads `civil` plus `mins` minutes (first occurrence; after the gap if none). */
function instantAt(civil: Civil, mins: number, timeZone: string): number {
  const asUtc = Date.UTC(civil.y, civil.m - 1, civil.d) + mins * MIN;
  const before = offsetAt(asUtc - DAY, timeZone);
  const after = offsetAt(asUtc + DAY, timeZone);
  const valid = [...new Set([before, after])].map((o) => asUtc - o).filter((t) => wallClockAsUtc(t, timeZone) === asUtc);
  if (valid.length > 0) return Math.min(...valid);
  return asUtc - before; // inside a gap: apply the offset from before it, which lands just after the gap
}

function windowsAround(now: number, w: Window, from: number, to: number): [number, number][] {
  const start = minutes(w.start);
  const end = minutes(w.end);
  if (start === end || w.days.length === 0) return [];
  const crosses = end <= start;
  const today = civilOf(now, w.timeZone);
  const out: [number, number][] = [];
  for (let n = from; n <= to; n += 1) {
    const day = addDays(today, n);
    if (!w.days.includes(dayOf(day)) || w.holidays?.includes(iso(day)) === true) continue;
    const open = instantAt(day, start, w.timeZone);
    const close = crosses ? instantAt(addDays(day, 1), end, w.timeZone) : instantAt(day, end, w.timeZone);
    if (close > open) out.push([open, close]);
  }
  return out;
}

/** Sorted intervals with overlapping or touching ones joined, so a boundary is always a real change. */
function merged(intervals: [number, number][]): [number, number][] {
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const [open, close] of sorted) {
    const last = out[out.length - 1];
    if (last !== undefined && open <= last[1]) last[1] = Math.max(last[1], close);
    else out.push([open, close]);
  }
  return out;
}

export function isActive(now: number, w: Window): boolean {
  return merged(windowsAround(now, w, -2, 1)).some(([open, close]) => now >= open && now < close);
}

/**
 * The milliseconds between two instants that fall inside the window: business time between a request and a review (F14).
 * Zero for an empty or backwards interval. A holiday or a day not listed adds nothing.
 */
export function activeMsBetween(from: number, to: number, w: Window): number {
  if (!(to > from)) return 0;
  const span = Math.ceil((to - from) / DAY) + 1;
  let total = 0;
  for (const [open, close] of merged(windowsAround(from, w, -2, span + 1))) {
    const a = Math.max(open, from);
    const b = Math.min(close, to);
    if (b > a) total += b - a;
  }
  return total;
}

/** The next instant after `now` at which the window opens or closes, or undefined if it never will. */
export function nextChange(now: number, w: Window): Change | undefined {
  // Ten days ahead covers a window of one day a week (and a holiday on it); two days back covers a window that opened yesterday.
  for (const [open, close] of merged(windowsAround(now, w, -2, 10))) {
    if (open > now) return { at: open, becomes: 'active' };
    // A stretch longer than the scan can see (every day, all day) never closes.
    if (close > now) return close - open > 9 * DAY ? undefined : { at: close, becomes: 'inactive' };
  }
  return undefined;
}

function label(t: number, timeZone: string, withDay: boolean): string {
  const time = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(t);
  const zone = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortGeneric' }).formatToParts(t).find((p) => p.type === 'timeZoneName')?.value ?? timeZone;
  const day = withDay ? `${new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(t)} ` : '';
  return `${day}${time} ${zone}`;
}

/** What Settings shows beside the key: `active until 20:00 ET`, `paused until Mon 06:00 ET`. */
export function describeWindow(now: number, w: Window): string {
  const active = isActive(now, w);
  const change = nextChange(now, w);
  if (change === undefined) return active ? 'active (always)' : 'paused (no active days)';
  const sameDay = iso(civilOf(change.at, w.timeZone)) === iso(civilOf(now, w.timeZone));
  return `${active ? 'active' : 'paused'} until ${label(change.at, w.timeZone, !sameDay)}`;
}
