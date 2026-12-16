// The service section's settings keys (ADR-0009): the resource rules of the background worker. All Global: they are about
// this machine, not a repo.

import type { Principal, SettingsRegistry, SettingsResolver } from '@prdash/contracts';
import { Type } from '@sinclair/typebox';
import type { ResourcePolicy } from './resource-guard.js';

export const SERVICE_KEYS = {
  pauseOnBattery: 'service.pauseOnBattery',
  pauseOnMetered: 'service.pauseOnMetered',
  treatNetworkAsMetered: 'service.treatNetworkAsMetered',
  engineNice: 'service.engineNice',
  worktreeQuotaBytes: 'service.worktreeQuotaBytes',
  logsQuotaBytes: 'service.logsQuotaBytes',
} as const;

const MB = 1024 * 1024;
export const SERVICE_DEFAULTS = {
  pauseOnBattery: true,
  pauseOnMetered: true,
  treatNetworkAsMetered: false,
  /** ADR-0009: engine processes run at nice 10. */
  engineNice: 10,
  worktreeQuotaBytes: 5 * 1024 * MB,
  /** Data-model Retention: logs 7 days or 100 MB. */
  logsQuotaBytes: 100 * MB,
} as const;

export function registerServiceSettings(registry: SettingsRegistry): void {
  const common = { combine: 'nearest' as const, minScope: 'global' as const, globalOnly: true, tab: 'Background', since: '0.1.0' };
  registry.define({ key: SERVICE_KEYS.pauseOnBattery, schema: Type.Boolean(), default: SERVICE_DEFAULTS.pauseOnBattery, ...common });
  registry.define({ key: SERVICE_KEYS.pauseOnMetered, schema: Type.Boolean(), default: SERVICE_DEFAULTS.pauseOnMetered, ...common });
  registry.define({ key: SERVICE_KEYS.treatNetworkAsMetered, schema: Type.Boolean(), default: SERVICE_DEFAULTS.treatNetworkAsMetered, ...common });
  registry.define({ key: SERVICE_KEYS.engineNice, schema: Type.Integer({ minimum: 0, maximum: 19 }), default: SERVICE_DEFAULTS.engineNice, ...common });
  registry.define({ key: SERVICE_KEYS.worktreeQuotaBytes, schema: Type.Integer({ minimum: 100 * MB }), default: SERVICE_DEFAULTS.worktreeQuotaBytes, ...common });
  registry.define({ key: SERVICE_KEYS.logsQuotaBytes, schema: Type.Integer({ minimum: 10 * MB }), default: SERVICE_DEFAULTS.logsQuotaBytes, ...common });
}

const GLOBAL = { level: 'global', key: 'global' } as const;

export async function readServiceSetting<T>(resolver: SettingsResolver, who: Principal, key: string): Promise<T> {
  return (await resolver.get<T>(key, GLOBAL, who)).value;
}

export async function readResourcePolicy(resolver: SettingsResolver, who: Principal): Promise<ResourcePolicy> {
  const [pauseOnBattery, pauseOnMetered, treatNetworkAsMetered] = await Promise.all([
    readServiceSetting<boolean>(resolver, who, SERVICE_KEYS.pauseOnBattery),
    readServiceSetting<boolean>(resolver, who, SERVICE_KEYS.pauseOnMetered),
    readServiceSetting<boolean>(resolver, who, SERVICE_KEYS.treatNetworkAsMetered),
  ]);
  return { pauseOnBattery, pauseOnMetered, treatNetworkAsMetered };
}
