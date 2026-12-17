import type { Principal, ScopeRef, Ulid } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { createKeyScopeTree, createMemorySettingsStore, createSettings, createSettingsRegistry, GLOBAL } from '../../settings/index.js';
import { SYNC_DEFAULTS, SYNC_KEYS, registerSyncSettings } from '../domain/settings.js';

// F01 T007 (D10 of the plan): the sync keys and how they resolve. What reads them comes with T013, T017 and T024.

const NOW = Date.UTC(2026, 11, 16, 10, 0, 0);
const me: Principal = { id: 'me' as Ulid, kind: 'local' };
const source: ScopeRef = { level: 'source', key: 'gh:github.com' };
const org: ScopeRef = { level: 'org', key: 'gh:github.com/acme' };
const api: ScopeRef = { level: 'repo', key: 'gh:github.com/acme/api' };
const web: ScopeRef = { level: 'repo', key: 'gh:github.com/acme/web' };

function setup() {
  const registry = createSettingsRegistry();
  registerSyncSettings(registry);
  let n = 0;
  const settings = createSettings({ registry, store: createMemorySettingsStore(), tree: createKeyScopeTree(), clock: { now: () => NOW, localDay: () => '2026-12-16' }, ids: { ulid: () => `S${++n}` as Ulid } });
  return { registry, settings, get: <T,>(key: string, scope: ScopeRef = GLOBAL) => settings.resolver.get<T>(key, scope, me).then((r) => r.value) };
}

describe('the sync settings keys', () => {
  it('registers the five keys, each with a default, a scope rule, a tab and the version that added it', () => {
    const { registry } = setup();
    expect(registry.list().map((d) => d.key).sort()).toEqual(['sync.eventRetentionDays', 'sync.excluded', 'sync.fullRefreshEvery', 'sync.intervalMinutes', 'sync.rateReservePercent']);
    for (const d of registry.list()) {
      expect(d.tab).toBe('Sync');
      expect(d.since).toBe('0.1.0');
      expect(d.combine).toBe('nearest');
    }
    expect(registry.get(SYNC_KEYS.excluded)).toMatchObject({ globalOnly: false, minScope: 'repo' });
    for (const k of [SYNC_KEYS.intervalMinutes, SYNC_KEYS.rateReservePercent, SYNC_KEYS.eventRetentionDays, SYNC_KEYS.fullRefreshEvery]) {
      expect(registry.get(k)).toMatchObject({ globalOnly: true, minScope: 'global' });
    }
  });

  it('defaults to a 5 minute interval, 10 percent reserve, 90 days of events, a full refresh every 30 cycles, nothing excluded (owner decision, 2026-12-16)', async () => {
    const { get } = setup();
    expect(await get(SYNC_KEYS.intervalMinutes)).toBe(5);
    expect(await get(SYNC_KEYS.rateReservePercent)).toBe(10);
    expect(await get(SYNC_KEYS.eventRetentionDays)).toBe(90);
    expect(await get(SYNC_KEYS.fullRefreshEvery)).toBe(30);
    expect(await get(SYNC_KEYS.excluded, api)).toBe(false);
    expect(SYNC_DEFAULTS).toEqual({ intervalMinutes: 5, excluded: false, rateReservePercent: 10, eventRetentionDays: 90, fullRefreshEvery: 30 });
  });

  it('keeps the interval a Global setting between 1 and 60 whole minutes', async () => {
    const { settings, get } = setup();
    await settings.set(SYNC_KEYS.intervalMinutes, GLOBAL, 15, me);
    expect(await get(SYNC_KEYS.intervalMinutes)).toBe(15);
    for (const bad of [0, 61, 2.5, '5']) await expect(settings.set(SYNC_KEYS.intervalMinutes, GLOBAL, bad, me)).rejects.toThrow();
    await expect(settings.set(SYNC_KEYS.intervalMinutes, source, 10, me)).rejects.toThrow(/Global only/);
    await expect(settings.set(SYNC_KEYS.intervalMinutes, api, 10, me)).rejects.toThrow(/Global only/);
  });

  it('bounds the other three: reserve 0 to 50 percent, retention 1 to 3650 days, full refresh every 1 to 1000 cycles', async () => {
    const { settings } = setup();
    await settings.set(SYNC_KEYS.rateReservePercent, GLOBAL, 0, me);
    await settings.set(SYNC_KEYS.rateReservePercent, GLOBAL, 50, me);
    await expect(settings.set(SYNC_KEYS.rateReservePercent, GLOBAL, 51, me)).rejects.toThrow();
    await expect(settings.set(SYNC_KEYS.rateReservePercent, GLOBAL, -1, me)).rejects.toThrow();
    await settings.set(SYNC_KEYS.eventRetentionDays, GLOBAL, 1, me);
    await expect(settings.set(SYNC_KEYS.eventRetentionDays, GLOBAL, 0, me)).rejects.toThrow();
    await expect(settings.set(SYNC_KEYS.eventRetentionDays, GLOBAL, 3651, me)).rejects.toThrow();
    await settings.set(SYNC_KEYS.fullRefreshEvery, GLOBAL, 1000, me);
    await expect(settings.set(SYNC_KEYS.fullRefreshEvery, GLOBAL, 0, me)).rejects.toThrow();
    await expect(settings.set(SYNC_KEYS.fullRefreshEvery, GLOBAL, 1001, me)).rejects.toThrow();
  });
});

describe('the exclusion cascade (sync.excluded, D4)', () => {
  it('excluding a source excludes everything under it, and an org excludes its repos', async () => {
    const { settings, get } = setup();
    await settings.set(SYNC_KEYS.excluded, org, true, me);
    expect(await get(SYNC_KEYS.excluded, api)).toBe(true);
    expect(await get(SYNC_KEYS.excluded, web)).toBe(true);
    expect(await get(SYNC_KEYS.excluded, org)).toBe(true);
    expect(await get(SYNC_KEYS.excluded, { level: 'repo', key: 'gh:github.com/other/x' })).toBe(false);
    await settings.set(SYNC_KEYS.excluded, source, true, me);
    expect(await get(SYNC_KEYS.excluded, { level: 'repo', key: 'gh:github.com/other/x' })).toBe(true);
  });

  it('lets a repo override its org either way, so one repo can be kept in an excluded org', async () => {
    const { settings, get } = setup();
    await settings.set(SYNC_KEYS.excluded, org, true, me);
    await settings.set(SYNC_KEYS.excluded, api, false, me);
    expect(await get(SYNC_KEYS.excluded, api)).toBe(false);
    expect(await get(SYNC_KEYS.excluded, web)).toBe(true);
    await settings.set(SYNC_KEYS.excluded, org, false, me);
    await settings.set(SYNC_KEYS.excluded, web, true, me);
    expect(await get(SYNC_KEYS.excluded, web)).toBe(true);
    expect(await get(SYNC_KEYS.excluded, api)).toBe(false);
  });

  it('says where an exclusion comes from, so the UI can show "excluded by acme"', async () => {
    const { settings } = setup();
    await settings.set(SYNC_KEYS.excluded, org, true, me);
    expect(await settings.resolver.get<boolean>(SYNC_KEYS.excluded, api, me)).toMatchObject({ value: true, from: org, layer: 'org' });
    expect(await settings.resolver.get<boolean>(SYNC_KEYS.excluded, web, me)).toMatchObject({ value: true, from: org });
  });

  it('takes only true or false', async () => {
    const { settings } = setup();
    await expect(settings.set(SYNC_KEYS.excluded, api, 'yes', me)).rejects.toThrow();
  });
});
