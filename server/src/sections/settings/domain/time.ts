// The time model's settings keys (#152): active hours, the time zone, locale, business hours and holidays. All resolve
// through the scope cascade, so a source, org/project or repo can have its own. Active hours decide when the worker may
// make unattended platform calls (the BackgroundGate); business hours decide how waiting time is counted (F14, F17).

import type { Principal, ResolvedValue, ScopeRef, SettingsRegistry } from '@prdash/contracts';
import { FormatRegistry, Type } from '@sinclair/typebox';
import { DAYS, describeWindow, type Day, type Window } from './active-window.js';
import { GLOBAL, type Settings } from './settings.js';

export const TIME_KEYS = {
  activeHours: 'time.activeHours',
  timeZone: 'time.timeZone',
  locale: 'time.locale',
  businessHours: 'time.businessHours',
  holidays: 'time.holidays',
} as const;

/** The owner's decision (2026-12-16): active hours are US Eastern, whatever zone the machine is in. */
export const DEFAULT_ACTIVE_HOURS = { timeZone: 'America/New_York', days: ['mon', 'tue', 'wed', 'thu', 'fri'] as Day[], start: '06:00', end: '20:00' };
export const DEFAULT_BUSINESS_HOURS = { days: ['mon', 'tue', 'wed', 'thu', 'fri'] as Day[], start: '09:00', end: '17:00' };

FormatRegistry.Set('iana-zone', (value) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return value.includes('/') || value === 'UTC';
  } catch {
    return false;
  }
});

const Days = Type.Array(Type.Union(DAYS.map((d) => Type.Literal(d))), { uniqueItems: true, maxItems: 7 });
const Start = Type.String({ pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' });
const End = Type.String({ pattern: '^(([01]\\d|2[0-3]):[0-5]\\d|24:00)$' });
const Zone = Type.String({ format: 'iana-zone' });

export const ActiveHoursSchema = Type.Object({ timeZone: Zone, days: Days, start: Start, end: End }, { additionalProperties: false });
export const BusinessHoursSchema = Type.Object({ days: Days, start: Start, end: End }, { additionalProperties: false });
export const HolidaySchema = Type.Object({ id: Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }), name: Type.Optional(Type.String({ maxLength: 80 })) }, { additionalProperties: false });

export interface Detected {
  timeZone: string;
  locale: string;
}

/** The machine's zone and locale, from Intl (no environment variables). */
export function detectEnvironment(): Detected {
  const o = Intl.DateTimeFormat().resolvedOptions();
  return { timeZone: o.timeZone, locale: o.locale };
}

export function registerTimeSettings(registry: SettingsRegistry, detected: Detected): void {
  const common = { minScope: 'repo' as const, globalOnly: false, since: '0.1.0' };
  registry.define({ key: TIME_KEYS.activeHours, schema: ActiveHoursSchema, default: DEFAULT_ACTIVE_HOURS, combine: 'nearest', tab: 'Sync', ...common });
  registry.define({ key: TIME_KEYS.timeZone, schema: Zone, default: detected.timeZone, combine: 'nearest', tab: 'General', ...common });
  // The locale formats dates and numbers; it is a user preference, so it is Global only.
  registry.define({ key: TIME_KEYS.locale, schema: Type.String({ pattern: '^[A-Za-z]{2,3}(-[A-Za-z0-9]+)*$' }), default: detected.locale, combine: 'nearest', tab: 'General', minScope: 'global', globalOnly: true, since: '0.1.0' });
  registry.define({ key: TIME_KEYS.businessHours, schema: BusinessHoursSchema, default: DEFAULT_BUSINESS_HOURS, combine: 'nearest', tab: 'General', ...common });
  registry.define({ key: TIME_KEYS.holidays, schema: Type.Array(HolidaySchema), default: [], combine: 'merge-by-id', tab: 'General', ...common });
}

/**
 * First run: store the detected zone and locale at Global so they stay put if the machine later moves. Returns true when it
 * wrote them. Active hours are not stored: they stay the owner's default until the user changes them.
 */
export async function recordDetected(settings: Settings, who: Principal, detected: Detected): Promise<boolean> {
  const existing = await settings.overrides(who);
  const has = (key: string): boolean => existing.some((r) => r.key === key && r.scope.level === 'global');
  let wrote = false;
  if (!has(TIME_KEYS.timeZone)) {
    await settings.set(TIME_KEYS.timeZone, GLOBAL, detected.timeZone, who);
    wrote = true;
  }
  if (!has(TIME_KEYS.locale)) {
    await settings.set(TIME_KEYS.locale, GLOBAL, detected.locale, who);
    wrote = true;
  }
  return wrote;
}

export interface TimeModel {
  /** The window in force at `scope`, and where it was set. */
  activeWindow(scope: ScopeRef, who: Principal): Promise<{ window: Window; from: ResolvedValue<unknown>['from'] }>;
  /** Business hours in the scope's own time zone, with its holidays. */
  businessWindow(scope: ScopeRef, who: Principal): Promise<Window>;
  /** `active until 20:00 ET` / `paused until Mon 06:00 ET`, for Settings. */
  describe(now: number, scope: ScopeRef, who: Principal): Promise<string>;
}

export function createTimeModel(settings: Settings): TimeModel {
  const get = <T>(key: string, scope: ScopeRef, who: Principal): Promise<ResolvedValue<T>> => settings.resolver.get<T>(key, scope, who);
  const activeWindow: TimeModel['activeWindow'] = async (scope, who) => {
    const r = await get<Window>(TIME_KEYS.activeHours, scope, who);
    return { window: { timeZone: r.value.timeZone, days: r.value.days, start: r.value.start, end: r.value.end }, from: r.from };
  };
  return {
    activeWindow,
    async businessWindow(scope, who) {
      const [hours, zone, holidays] = await Promise.all([
        get<{ days: Day[]; start: string; end: string }>(TIME_KEYS.businessHours, scope, who),
        get<string>(TIME_KEYS.timeZone, scope, who),
        get<{ id: string }[]>(TIME_KEYS.holidays, scope, who),
      ]);
      return { timeZone: zone.value, days: hours.value.days, start: hours.value.start, end: hours.value.end, holidays: holidays.value.map((h) => h.id).sort() };
    },
    async describe(now, scope, who) {
      return describeWindow(now, (await activeWindow(scope, who)).window);
    },
  };
}
