import type { SettingsRegistry } from '@prdash/contracts';
import { Type } from '@sinclair/typebox';

/**
 * The settings `sync` owns (plan D10, F01 T007). They are registered with the core ones in `registrations.ts` and read only
 * through the resolver (`prdash/no-raw-setting`). What reads them: the sources service (T013), the poll job (T017), the
 * exclusion engine (T024) and the event-log prune.
 */
export const SYNC_KEYS = {
  /** How often an unattended poll runs, only inside active hours. Owner decision, 2026-12-16: 5 minutes. */
  intervalMinutes: 'sync.intervalMinutes',
  /** True for a source, org or repo that is not synced: no request is made for it and its PRs leave every view. A repo can override its org. */
  excluded: 'sync.excluded',
  /** Percent of each rate window left for the user's own tools. */
  rateReservePercent: 'sync.rateReservePercent',
  /** Days the change-event log is kept (ADR-0011). */
  eventRetentionDays: 'sync.eventRetentionDays',
  /** Every this many cycles, re-read all open PRs, to catch what `updated` cursors miss. */
  fullRefreshEvery: 'sync.fullRefreshEvery',
} as const;

export const SYNC_DEFAULTS = {
  intervalMinutes: 5,
  excluded: false,
  rateReservePercent: 10,
  eventRetentionDays: 90,
  fullRefreshEvery: 30,
} as const;

export function registerSyncSettings(registry: SettingsRegistry): void {
  const common = { combine: 'nearest', tab: 'Sync', since: '0.1.0' } as const;
  const global = { ...common, minScope: 'global', globalOnly: true } as const;
  registry.define({ key: SYNC_KEYS.intervalMinutes, schema: Type.Integer({ minimum: 1, maximum: 60 }), default: SYNC_DEFAULTS.intervalMinutes, ...global });
  registry.define({ key: SYNC_KEYS.excluded, schema: Type.Boolean(), default: SYNC_DEFAULTS.excluded, ...common, minScope: 'repo', globalOnly: false });
  registry.define({ key: SYNC_KEYS.rateReservePercent, schema: Type.Integer({ minimum: 0, maximum: 50 }), default: SYNC_DEFAULTS.rateReservePercent, ...global });
  registry.define({ key: SYNC_KEYS.eventRetentionDays, schema: Type.Integer({ minimum: 1, maximum: 3650 }), default: SYNC_DEFAULTS.eventRetentionDays, ...global });
  registry.define({ key: SYNC_KEYS.fullRefreshEvery, schema: Type.Integer({ minimum: 1, maximum: 1000 }), default: SYNC_DEFAULTS.fullRefreshEvery, ...global });
}
