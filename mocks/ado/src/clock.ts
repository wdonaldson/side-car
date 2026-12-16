/** Time as the mock sees it. Tests pass a fixed clock so reset times and dates are exact. */
export interface MockClock {
  /** UTC milliseconds. */
  now(): number;
}

export interface FixedClock extends MockClock {
  set(ms: number): void;
  advance(ms: number): void;
}

export function createFixedClock(start: string | number): FixedClock {
  let t = typeof start === 'string' ? Date.parse(start) : start;
  if (Number.isNaN(t)) throw new TypeError(`Invalid clock start "${String(start)}"`);
  return {
    now: () => t,
    set: (ms) => { t = ms; },
    advance: (ms) => { t += ms; },
  };
}
