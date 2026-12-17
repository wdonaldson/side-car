/** A day as the shell's screens show it. */
const day = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

export const formatDay = (ms: number): string => day.format(new Date(ms));
