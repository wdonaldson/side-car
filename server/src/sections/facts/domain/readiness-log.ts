// What one read of the queue says about merge readiness, for the log (F05 T024, data-model: Events and logs; Constitution XI): how many
// rows are ready, not ready and unknown, and how many unknown lines each cause accounts for. Counts only: never a PR key, a title, a
// check name or a reviewer's name reaches the log.

import type { Readiness, UnknownCause } from './readiness.js';

export interface ReadinessCounts {
  rows: number;
  ready: number;
  notReady: number;
  unknown: number;
  /** Unknown lines by cause (a row with two unknown lines counts in two causes). */
  causes: Partial<Record<UnknownCause, number>>;
}

export function countReadiness(readings: readonly (Pick<Readiness, 'state' | 'unknownBecause'> | undefined)[]): ReadinessCounts {
  const counts: ReadinessCounts = { rows: 0, ready: 0, notReady: 0, unknown: 0, causes: {} };
  for (const r of readings) {
    counts.rows += 1;
    // A row with no readiness at all is not known, the same as the views read it (F05 T026).
    if (r === undefined || r.state === 'unknown') counts.unknown += 1;
    else if (r.state === 'ready') counts.ready += 1;
    else counts.notReady += 1;
    for (const u of r?.unknownBecause ?? []) counts.causes[u.cause] = (counts.causes[u.cause] ?? 0) + 1;
  }
  return counts;
}
