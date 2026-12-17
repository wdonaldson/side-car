import type { Clock, Ids, Principal, ScopeRef, Ulid } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { createMemoryScopeTree, createMemorySettingsStore, createSettings, createSettingsRegistry, GLOBAL, SettingsError, type SettingChange } from '../../settings/index.js';
import { DEFAULT_P75_HOURS, DEFAULT_WEIGHTS, RANKING_KEYS, readRankingSettings, registerRankingSettings } from '../domain/weights.js';

// T007, AC-F02-2.2: the nine weights and the default p75 are Global settings, read only through the resolver.

const me: Principal = { id: 'me' as Ulid, kind: 'local' };
const source: ScopeRef = { level: 'source', key: 'gh:github.com' };

function setup() {
  const tree = createMemoryScopeTree();
  tree.add(source, GLOBAL);
  const registry = createSettingsRegistry();
  registerRankingSettings(registry);
  let n = 0;
  const clock: Clock = { now: () => 5, localDay: () => '2026-12-16' };
  const ids: Ids = { ulid: () => `R${++n}` as Ulid };
  const changes: SettingChange[] = [];
  const settings = createSettings({ registry, store: createMemorySettingsStore(), tree, clock, ids, onChange: (c) => changes.push(c) });
  return { settings, registry, changes };
}

describe('the keys', () => {
  it('registers nine weights and the default p75, each named <section>.<name>', () => {
    const { registry } = setup();
    const keys = Object.values(RANKING_KEYS);
    expect(keys).toHaveLength(10);
    for (const k of keys) {
      expect(k).toMatch(/^ranking\.[A-Za-z][A-Za-z0-9]*$/);
      expect(registry.get(k)).toBeDefined();
    }
  });

  it('are Global only in v0.1 (decision 6)', () => {
    const { registry } = setup();
    for (const k of Object.values(RANKING_KEYS)) expect(registry.get(k)).toMatchObject({ globalOnly: true, minScope: 'global' });
  });

  it('default p75 is 24 working hours (decision 5), and the weights start from the prototype numbers on an unbounded scale (decision 1)', async () => {
    const { settings } = setup();
    expect(DEFAULT_P75_HOURS).toBe(24);
    const read = await readRankingSettings(settings.resolver, me);
    expect(read).toEqual({ weights: DEFAULT_WEIGHTS, defaultP75Hours: 24 });
    for (const w of Object.values(DEFAULT_WEIGHTS)) expect(w).toBeGreaterThanOrEqual(0);
    expect(await settings.resolver.get(RANKING_KEYS.age, GLOBAL, me)).toMatchObject({ from: 'default' });
  });
});

describe('changing them (AC-F02-2.2)', () => {
  it('a changed weight is read back, the others stay, and the change is reported once for the Activity log', async () => {
    const { settings, changes } = setup();
    await settings.set(RANKING_KEYS.blocking, GLOBAL, 40, me);
    const read = await readRankingSettings(settings.resolver, me);
    expect(read.weights.blocking).toBe(40);
    expect(read.weights.age).toBe(DEFAULT_WEIGHTS.age);
    expect(changes).toEqual([{ key: RANKING_KEYS.blocking, scope: GLOBAL, from: undefined, to: 40, who: me }]);
    expect(await settings.resolver.get(RANKING_KEYS.blocking, GLOBAL, me)).toMatchObject({ value: 40, layer: 'global' });
  });

  it('a weight of zero switches a signal off, and a weight above the prototype numbers is allowed (unbounded)', async () => {
    const { settings } = setup();
    await settings.set(RANKING_KEYS.ai, GLOBAL, 0, me);
    await settings.set(RANKING_KEYS.age, GLOBAL, 500, me);
    const { weights } = await readRankingSettings(settings.resolver, me);
    expect(weights.ai).toBe(0);
    expect(weights.age).toBe(500);
  });

  it('a reset gives the default back', async () => {
    const { settings } = setup();
    await settings.set(RANKING_KEYS.checks, GLOBAL, 9, me);
    expect(await settings.reset(RANKING_KEYS.checks, GLOBAL, me)).toBe(true);
    expect((await readRankingSettings(settings.resolver, me)).weights.checks).toBe(DEFAULT_WEIGHTS.checks);
  });

  it('refuses a value that is not a non-negative number, and any scope below Global', async () => {
    const { settings } = setup();
    for (const bad of [-1, 'ten', null, Number.NaN]) {
      await expect(settings.set(RANKING_KEYS.age, GLOBAL, bad, me)).rejects.toBeInstanceOf(SettingsError);
    }
    await expect(settings.set(RANKING_KEYS.age, source, 5, me)).rejects.toMatchObject({ code: 'scope-not-allowed' });
  });

  it('the default p75 must be above zero hours', async () => {
    const { settings } = setup();
    await expect(settings.set(RANKING_KEYS.defaultP75Hours, GLOBAL, 0, me)).rejects.toBeInstanceOf(SettingsError);
    await settings.set(RANKING_KEYS.defaultP75Hours, GLOBAL, 16, me);
    expect((await readRankingSettings(settings.resolver, me)).defaultP75Hours).toBe(16);
  });
});
