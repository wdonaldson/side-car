// History's date filter (F02 T037, AC-F02-7.2, decision 15): a preset (the last 7, 30 or 90 days) or a custom range of whole
// local days, both ends included. Pure, so it is tested without a screen. The address holds `days` (a preset, or `range`)
// and, for a range, `from` and `to` as `YYYY-MM-DD`.

const DAY = 86_400_000;
const PRESETS = ['7', '30', '90'] as const;
const DAY_FORMAT = /^(\d{4})-(\d{2})-(\d{2})$/;

/** What the query asks the service for, or why it cannot. */
export type ClosedRange = { since?: string; until?: string } | { error: string };

/** The start of a local day written `YYYY-MM-DD`, or undefined when it is not a real day. */
export function dayStart(text: string): number | undefined {
  const m = DAY_FORMAT.exec(text);
  if (m === null) return undefined;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d);
  return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d ? date.getTime() : undefined;
}

/** The start of the day after the one at `start`, counted in calendar days so a clock change keeps the day whole. */
const nextDay = (start: number): number => {
  const d = new Date(start);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
};

export function closedRange(f: { days: string; from: string; to: string }, now: number): ClosedRange {
  if ((PRESETS as readonly string[]).includes(f.days)) return { since: String(now - Number(f.days) * DAY) };
  if (f.days !== 'range') return {};
  const from = f.from === '' ? undefined : dayStart(f.from);
  const to = f.to === '' ? undefined : dayStart(f.to);
  if (f.from !== '' && from === undefined) return { error: 'From is not a date. Use a day like 2026-12-01.' };
  if (f.to !== '' && to === undefined) return { error: 'To is not a date. Use a day like 2026-12-01.' };
  if (from !== undefined && to !== undefined && from > to) return { error: 'From is after To. Put the dates in order.' };
  return { ...(from === undefined ? {} : { since: String(from) }), ...(to === undefined ? {} : { until: String(nextDay(to)) }) };
}
