import type { Clock, Ids, Principal, ScopeRef, Ulid } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { createMemoryScopeTree } from '../adapters/memory-scope-tree.js';
import { createMemorySettingsStore } from '../adapters/memory-store.js';
import { createSettings, GLOBAL } from '../domain/settings.js';
import { createSettingsRegistry } from '../domain/registry.js';
import { createTimeModel, detectEnvironment, recordDetected, registerTimeSettings, TIME_KEYS } from '../domain/time.js';

// #152: active hours default to US Eastern (owner decision), whatever zone the machine is in; the time zone, business
// hours and holidays are detected or defaulted at Global and overridable per source, org/project and repo.

const me: Principal = { id: 'me' as Ulid, kind: 'local' };
const source: ScopeRef = { level: 'source', key: 'gh:github.com' };
const org: ScopeRef = { level: 'org', key: 'gh:github.com/acme' };
const repo: ScopeRef = { level: 'repo', key: 'gh:github.com/acme/api' };
const z = (iso: string): number => Date.parse(iso);

function setup(detected = { timeZone: 'Europe/Berlin', locale: 'de-DE' }) {
  const tree = createMemoryScopeTree();
  tree.add(source, GLOBAL);
  tree.add(org, source);
  tree.add(repo, org);
  const registry = createSettingsRegistry();
  registerTimeSettings(registry, detected);
  let n = 0;
  const clock: Clock = { now: () => 5, localDay: () => '2026-12-16' };
  const ids: Ids = { ulid: () => `T${++n}` as Ulid };
  const settings = createSettings({ registry, store: createMemorySettingsStore(), tree, clock, ids });
  return { settings, registry, time: createTimeModel(settings) };
}

describe('the keys and their defaults', () => {
  it('registers activeHours with the owner\'s default: US Eastern, Mon-Fri 06:00-20:00, not the detected zone', async () => {
    const { settings } = setup({ timeZone: 'Asia/Tokyo', locale: 'ja-JP' });
    expect(await settings.resolver.get(TIME_KEYS.activeHours, GLOBAL, me)).toEqual({
      value: { timeZone: 'America/New_York', days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '06:00', end: '20:00' },
      from: 'default',
      layer: 'default',
    });
  });

  it('registers timeZone and locale with the detected values as defaults, and business hours Mon-Fri 09:00-17:00 with no holidays', async () => {
    const { settings } = setup({ timeZone: 'Asia/Tokyo', locale: 'ja-JP' });
    expect((await settings.resolver.get(TIME_KEYS.timeZone, GLOBAL, me)).value).toBe('Asia/Tokyo');
    expect((await settings.resolver.get(TIME_KEYS.locale, GLOBAL, me)).value).toBe('ja-JP');
    expect((await settings.resolver.get(TIME_KEYS.businessHours, GLOBAL, me)).value).toEqual({ days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '09:00', end: '17:00' });
    expect((await settings.resolver.get(TIME_KEYS.holidays, GLOBAL, me)).value).toEqual([]);
  });

  it('detects the machine\'s zone and locale with Intl', () => {
    const d = detectEnvironment();
    expect(() => new Intl.DateTimeFormat('en-US', { timeZone: d.timeZone })).not.toThrow();
    expect(d.locale).toMatch(/^[a-z]{2,3}(-[A-Za-z0-9]+)*$/);
  });

  it('refuses a zone that is not an IANA name, a time that is not a time, and a duplicate day', async () => {
    const { settings } = setup();
    const good = { timeZone: 'Europe/London', days: ['mon'], start: '08:00', end: '16:00' };
    await expect(settings.set(TIME_KEYS.activeHours, GLOBAL, good, me)).resolves.toBeUndefined();
    await expect(settings.set(TIME_KEYS.activeHours, GLOBAL, { ...good, timeZone: 'Mars/Olympus' }, me)).rejects.toMatchObject({ code: 'invalid-value' });
    await expect(settings.set(TIME_KEYS.activeHours, GLOBAL, { ...good, start: '25:00' }, me)).rejects.toMatchObject({ code: 'invalid-value' });
    await expect(settings.set(TIME_KEYS.activeHours, GLOBAL, { ...good, end: '24:30' }, me)).rejects.toMatchObject({ code: 'invalid-value' });
    await expect(settings.set(TIME_KEYS.activeHours, GLOBAL, { ...good, days: ['mon', 'mon'] }, me)).rejects.toMatchObject({ code: 'invalid-value' });
    await expect(settings.set(TIME_KEYS.activeHours, GLOBAL, { ...good, days: ['funday'] }, me)).rejects.toMatchObject({ code: 'invalid-value' });
    await expect(settings.set(TIME_KEYS.activeHours, GLOBAL, { ...good, end: '24:00' }, me)).resolves.toBeUndefined();
  });
});

describe('first run: the detected zone and locale are stored at Global', () => {
  it('writes them once, and leaves a later machine change alone', async () => {
    const { settings } = setup();
    expect(await recordDetected(settings, me, { timeZone: 'Europe/Berlin', locale: 'de-DE' })).toBe(true);
    expect(await settings.resolver.get(TIME_KEYS.timeZone, repo, me)).toMatchObject({ value: 'Europe/Berlin', from: GLOBAL });
    expect(await recordDetected(settings, me, { timeZone: 'Asia/Tokyo', locale: 'ja-JP' })).toBe(false);
    expect((await settings.resolver.get(TIME_KEYS.timeZone, repo, me)).value).toBe('Europe/Berlin');
  });

  it('does not store activeHours: that stays the owner\'s default until the user changes it', async () => {
    const { settings } = setup();
    await recordDetected(settings, me, { timeZone: 'Europe/Berlin', locale: 'de-DE' });
    const rows = await settings.overrides(me);
    expect(rows.map((r) => r.key).sort()).toEqual([TIME_KEYS.locale, TIME_KEYS.timeZone]);
  });
});

describe('through the cascade', () => {
  it('a repo with its own window overrides the Global one, with provenance, and the others keep Global', async () => {
    const { settings, time } = setup();
    await settings.set(TIME_KEYS.activeHours, repo, { timeZone: 'Asia/Kolkata', days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '09:00', end: '18:00' }, me);
    const own = await time.activeWindow(repo, me);
    expect(own.from).toEqual(repo);
    expect(own.window).toMatchObject({ timeZone: 'Asia/Kolkata', start: '09:00', end: '18:00' });
    const inherited = await time.activeWindow(org, me);
    expect(inherited.from).toBe('default');
    expect(inherited.window).toMatchObject({ timeZone: 'America/New_York', start: '06:00' });
  });

  it('describes the current state at a scope: "active until 20:00 ET" and, in its own zone, the repo\'s window', async () => {
    const { settings, time } = setup();
    await settings.set(TIME_KEYS.activeHours, repo, { timeZone: 'Asia/Kolkata', days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '09:00', end: '18:00' }, me);
    expect(await time.describe(z('2026-12-16T15:00:00Z'), org, me)).toBe('active until 20:00 ET');
    expect(await time.describe(z('2026-12-16T15:00:00Z'), repo, me)).toMatch(/^paused until Thu 09:00 /); // 20:30 IST Wednesday
  });

  it('business hours use the time zone of the same scope, and the holidays merged along the path', async () => {
    const { settings, time } = setup();
    await settings.set(TIME_KEYS.timeZone, GLOBAL, 'Europe/Berlin', me);
    await settings.set(TIME_KEYS.timeZone, org, 'America/Chicago', me); // a team in another zone
    await settings.set(TIME_KEYS.holidays, GLOBAL, { id: '2026-12-25', name: 'Christmas' }, me, '2026-12-25');
    await settings.set(TIME_KEYS.holidays, repo, { id: '2026-12-28' }, me, '2026-12-28');
    await settings.set(TIME_KEYS.businessHours, repo, { days: ['mon', 'tue', 'wed', 'thu'], start: '08:00', end: '16:00' }, me);
    expect(await time.businessWindow(source, me)).toEqual({ timeZone: 'Europe/Berlin', days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '09:00', end: '17:00', holidays: ['2026-12-25'] });
    expect(await time.businessWindow(repo, me)).toEqual({ timeZone: 'America/Chicago', days: ['mon', 'tue', 'wed', 'thu'], start: '08:00', end: '16:00', holidays: ['2026-12-25', '2026-12-28'] });
  });
});
