/** Small formatters for dates on screens that list past work. */
const day = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

export const formatDay = (ms: number): string => day.format(new Date(ms));
