import type { Principal, SettingsRegistry, SettingsResolver } from '@prdash/contracts';
import { Type } from '@sinclair/typebox';
import { GLOBAL } from '../../settings/index.js';

/**
 * The Focus settings (F03 T004, AC-F03-1.3 and AC-F03-6.5; data-model.md "Settings keys"). Three personal choices, all Global in
 * v0.1. The thresholds that are team policy (days waiting, branch globs, priority) are criterion parameters in the pack and
 * resolve through the scope cascade, not here. Read only through the resolver; a change goes to the Activity log through the
 * settings section's `onChange`, like every setting.
 */
export const FOCUS_KEYS = {
  /** Critical warns when it holds more items than this. */
  criticalWarnAt: 'focus.criticalWarnAt',
  /** The personal cap on reviews in progress. */
  reviewSlotCap: 'focus.reviewSlotCap',
  /** The local hour "tomorrow" and the checks fallback wake a snooze, on a business day of the active-hours setting. */
  morningHour: 'focus.morningHour',
} as const;

export interface FocusSettings {
  criticalWarnAt: number;
  reviewSlotCap: number;
  morningHour: number;
}

export const FOCUS_DEFAULTS: FocusSettings = { criticalWarnAt: 5, reviewSlotCap: 5, morningHour: 9 };

export function registerFocusSettings(registry: SettingsRegistry): void {
  const common = { combine: 'nearest' as const, minScope: 'global' as const, globalOnly: true, tab: 'Focus', since: '0.1.0' };
  registry.define({ key: FOCUS_KEYS.criticalWarnAt, schema: Type.Integer({ minimum: 1, maximum: 50 }), default: FOCUS_DEFAULTS.criticalWarnAt, ...common });
  registry.define({ key: FOCUS_KEYS.reviewSlotCap, schema: Type.Integer({ minimum: 1, maximum: 20 }), default: FOCUS_DEFAULTS.reviewSlotCap, ...common });
  registry.define({ key: FOCUS_KEYS.morningHour, schema: Type.Integer({ minimum: 0, maximum: 23 }), default: FOCUS_DEFAULTS.morningHour, ...common });
}

/** The three in force, read through the resolver at Global. */
export async function readFocusSettings(resolver: SettingsResolver, who: Principal): Promise<FocusSettings> {
  const get = async (key: string): Promise<number> => (await resolver.get<number>(key, GLOBAL, who)).value;
  return { criticalWarnAt: await get(FOCUS_KEYS.criticalWarnAt), reviewSlotCap: await get(FOCUS_KEYS.reviewSlotCap), morningHour: await get(FOCUS_KEYS.morningHour) };
}
