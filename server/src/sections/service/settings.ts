// The service section's settings keys (ADR-0009): the resource limits of the background worker (engine priority, disk quotas, retention). All Global: they are about
// this machine, not a repo.

import type { Principal, SettingsRegistry, SettingsResolver } from '@prdash/contracts';
import { Type } from '@sinclair/typebox';

export const SERVICE_KEYS = {
  engineNice: 'service.engineNice',
  worktreeQuotaBytes: 'service.worktreeQuotaBytes',
  logsQuotaBytes: 'service.logsQuotaBytes',
  logsKeepDays: 'service.logsKeepDays',
  runsQuotaBytes: 'service.runsQuotaBytes',
  runsKeepDays: 'service.runsKeepDays',
} as const;

const MB = 1024 * 1024;
export const SERVICE_DEFAULTS = {
  /** ADR-0009: engine processes run at nice 10. */
  engineNice: 10,
  worktreeQuotaBytes: 5 * 1024 * MB,
  /** Data-model Retention: logs 7 days or 100 MB. */
  logsQuotaBytes: 100 * MB,
  /** Data-model Retention: logs 7 days. */
  logsKeepDays: 7,
  /** ADR-0009: per-run logs `<data dir>/runs/<day>/<runId>/` are kept 30 days or 500 MB. */
  runsQuotaBytes: 500 * MB,
  runsKeepDays: 30,
} as const;

export function registerServiceSettings(registry: SettingsRegistry): void {
  const common = { combine: 'nearest' as const, minScope: 'global' as const, globalOnly: true, tab: 'Background', since: '0.1.0' };
  registry.define({ key: SERVICE_KEYS.engineNice, schema: Type.Integer({ minimum: 0, maximum: 19 }), default: SERVICE_DEFAULTS.engineNice, ...common });
  registry.define({ key: SERVICE_KEYS.worktreeQuotaBytes, schema: Type.Integer({ minimum: 100 * MB }), default: SERVICE_DEFAULTS.worktreeQuotaBytes, ...common });
  registry.define({ key: SERVICE_KEYS.logsQuotaBytes, schema: Type.Integer({ minimum: 10 * MB }), default: SERVICE_DEFAULTS.logsQuotaBytes, ...common });
  registry.define({ key: SERVICE_KEYS.logsKeepDays, schema: Type.Integer({ minimum: 1, maximum: 365 }), default: SERVICE_DEFAULTS.logsKeepDays, ...common });
  registry.define({ key: SERVICE_KEYS.runsQuotaBytes, schema: Type.Integer({ minimum: 50 * MB }), default: SERVICE_DEFAULTS.runsQuotaBytes, ...common });
  registry.define({ key: SERVICE_KEYS.runsKeepDays, schema: Type.Integer({ minimum: 1, maximum: 365 }), default: SERVICE_DEFAULTS.runsKeepDays, ...common });
}

const GLOBAL = { level: 'global', key: 'global' } as const;

export async function readServiceSetting<T>(resolver: SettingsResolver, who: Principal, key: string): Promise<T> {
  return (await resolver.get<T>(key, GLOBAL, who)).value;
}
