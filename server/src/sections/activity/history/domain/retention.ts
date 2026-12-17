// History retention (F02 T026, AC-F02-7.3): closed PRs are kept for `history.retentionDays` days (180 by default), then a
// recurring job removes them and writes one Activity entry for the run. This file is the rule and the setting; the worker
// schedules it (ADR-0009), like the Activity prune next to it.

import type { SettingsRegistry } from '@prdash/contracts';
import { Type } from '@sinclair/typebox';
import type { ClosedPrStore } from './closed-pr.js';
import { DEFAULT_HISTORY_RETENTION_DAYS } from './history.js';

export const HISTORY_RETENTION_KEY = 'history.retentionDays';
const DAY_MS = 86_400_000;

export function registerHistorySettings(registry: SettingsRegistry): void {
  registry.define({
    key: HISTORY_RETENTION_KEY,
    schema: Type.Union([Type.Literal(30), Type.Literal(90), Type.Literal(180), Type.Literal(365)]),
    default: DEFAULT_HISTORY_RETENTION_DAYS,
    combine: 'nearest',
    minScope: 'global',
    globalOnly: true,
    tab: 'Local storage',
    since: '0.1.0',
  });
}

export interface PruneHistoryDeps {
  closed: ClosedPrStore;
  ownerId: string;
  now: () => number;
  /** The setting, read at each run, so a change takes effect at the next prune. */
  retentionDays: () => Promise<number>;
  /** Writes the Activity entry for the run: it is told what was removed and why, in words. */
  record: (detail: string) => Promise<void>;
}

/** Removes the owner's closed PRs past retention and records one Activity entry for the run (also when nothing went). Returns how many went. */
export async function pruneHistory(deps: PruneHistoryDeps): Promise<number> {
  const days = await deps.retentionDays();
  if (!Number.isSafeInteger(days) || days < 1) throw new RangeError(`History retention must be a whole number of days, not ${String(days)}.`);
  const removed = await deps.closed.prune(deps.ownerId, deps.now() - days * DAY_MS);
  const unit = removed === 1 ? 'closed PR' : 'closed PRs';
  await deps.record(removed === 0 ? `History retention: nothing older than ${String(days)} days to remove.` : `History retention: removed ${String(removed)} ${unit} closed more than ${String(days)} days ago.`);
  return removed;
}
