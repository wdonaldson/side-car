/** Small formatters for dates and names on screens that list closed work. */
const day = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

export const formatDay = (ms: number): string => day.format(new Date(ms));

/** "yesterday", "5 days ago", "3 months ago": how long since `ms`, as of `now`. */
export function ago(ms: number, now: number = Date.now()): string {
  const days = Math.max(0, Math.floor((now - ms) / 86_400_000));
  if (days < 1) return 'today';
  if (days < 60) return relative.format(-days, 'day');
  return relative.format(-Math.floor(days / 30), 'month');
}

export const SOURCE_NAME: Readonly<Record<string, string>> = { github: 'GitHub', ado: 'Azure DevOps' };

const STATE_NAME: Readonly<Record<string, string>> = { merged: 'Merged', closed: 'Closed', completed: 'Completed', abandoned: 'Abandoned' };
export const stateName = (finalState: string): string => STATE_NAME[finalState] ?? finalState;

/** A link is shown only for a web address: a value that is not one (a script, a data URL) is never made clickable. */
export const safeHref = (url: string): string | undefined => (/^https:\/\//i.test(url) ? url : undefined);
