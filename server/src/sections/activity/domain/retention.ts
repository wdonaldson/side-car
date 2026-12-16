// Activity retention (AC-F13-4.4, ADR-0017): entries past their age are pruned, except posts, which are kept for a year.
// The age is the `activity.retentionDays` setting (30, 90, 180 or 365 days; 180 by default, from the data model's Retention table). The worker runs the prune as a
// recurring job once a day (ADR-0009); this file is the rule and the setting, with no scheduling in it.

import type { SettingsRegistry } from '@prdash/contracts';
import { Type } from '@sinclair/typebox';
import type { ActivityCutoffs, ActivityStore } from './store.js';

export const ACTIVITY_RETENTION_KEY = 'activity.retentionDays';
export const DEFAULT_RETENTION_DAYS = 180;
/** A post is the record of something sent to a platform on the user's behalf, so it outlives the other entries. */
export const POST_RETENTION_DAYS = 365;
const DAY_MS = 86_400_000;

export function registerActivitySettings(registry: SettingsRegistry): void {
  registry.define({
    key: ACTIVITY_RETENTION_KEY,
    schema: Type.Union([Type.Literal(30), Type.Literal(90), Type.Literal(180), Type.Literal(365)]),
    default: DEFAULT_RETENTION_DAYS,
    combine: 'nearest',
    minScope: 'global',
    globalOnly: true,
    tab: 'Local storage',
    since: '0.1.0',
  });
}

/** Where to cut for entries kept `retentionDays` days. Posts go at a year, or at `retentionDays` when that is longer. */
export function retentionCutoffs(now: number, retentionDays: number): ActivityCutoffs {
  if (!Number.isSafeInteger(retentionDays) || retentionDays < 1) throw new RangeError(`Retention must be a whole number of days, not ${String(retentionDays)}.`);
  return { before: now - retentionDays * DAY_MS, postsBefore: now - Math.max(retentionDays, POST_RETENTION_DAYS) * DAY_MS };
}

export interface PruneDeps {
  store: ActivityStore;
  ownerId: string;
  now: () => number;
  /** The setting, read at each run. */
  retentionDays: () => Promise<number>;
}

/** Removes the owner's entries past their age; returns how many went. */
export async function pruneActivity(deps: PruneDeps): Promise<number> {
  return deps.store.prune(deps.ownerId, retentionCutoffs(deps.now(), await deps.retentionDays()));
}
