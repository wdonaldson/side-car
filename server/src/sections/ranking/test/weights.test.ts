import type { Clock, Ids, Principal, ScopeRef, Ulid } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { createMemoryScopeTree, createMemorySettingsStore, createSettings, createSettingsRegistry, GLOBAL, SettingsError, type SettingChange } from '../../settings/index.js';
import { DEFAULT_P75_HOURS, DEFAULT_SIZE_BUDGET, DEFAULT_WEIGHTS, RANKING_KEYS, readRankingSettings, registerRankingSettings, showDraftsOf, sizeBudgetFor } from '../domain/weights.js';

// T007, AC-F02-2.2: the nine weights and the default p75 are Global settings, read only through the resolver.

const me: Principal = { id: 'me' as Ulid, kind: 'local' };
const source: ScopeRef = { level: 'source', key: 'gh:github.com' };
const org: ScopeRef = { level: 'org', key: 'gh:github.com/contoso' };
const repo: ScopeRef = { level: 'repo', key: 'gh:github.com/contoso/api' };
const other: ScopeRef = { level: 'repo', key: 'gh:github.com/contoso/web' };

function setup() {
  const tree = createMemoryScopeTree();
  tree.add(source, GLOBAL);
  tree.add(org, source);
  tree.add(repo, org);
  tree.add(other, org);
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
  it('registers nine weights, the default p75, the size budget and Show draft PRs, each named <section>.<name>', () => {
    const { registry } = setup();
    const keys = Object.values(RANKING_KEYS);
    expect(keys).toHaveLength(12);
    for (const k of keys) {
      expect(k).toMatch(/^ranking\.[A-Za-z][A-Za-z0-9]*$/);
      expect(registry.get(k)).toBeDefined();
    }
  });

  it('are Global only in v0.1 (decision 6), except the size budget, which a scope may set', () => {
    const { registry } = setup();
    for (const k of Object.values(RANKING_KEYS).filter((k) => k !== RANKING_KEYS.sizeBudget)) expect(registry.get(k)).toMatchObject({ globalOnly: true, minScope: 'global' });
    expect(registry.get(RANKING_KEYS.sizeBudget)).toMatchObject({ globalOnly: false, minScope: 'repo', combine: 'nearest' });
  });

  it('the size budget is 400 changed lines unless a scope says otherwise, and the nearest scope wins', async () => {
    const { settings } = setup();
    expect(DEFAULT_SIZE_BUDGET).toBe(400);
    expect(await sizeBudgetFor(settings.resolver, me, repo)).toBe(400);
    await settings.set(RANKING_KEYS.sizeBudget, org, 800, me);
    expect(await sizeBudgetFor(settings.resolver, me, repo)).toBe(800);
    await settings.set(RANKING_KEYS.sizeBudget, repo, 1200, me);
    expect(await sizeBudgetFor(settings.resolver, me, repo)).toBe(1200);
    expect(await sizeBudgetFor(settings.resolver, me, other)).toBe(800);
    expect((await readRankingSettings(settings.resolver, me)).sizeBudget).toBe(400);
  });

  it('default p75 is 24 working hours (decision 5), and the weights start from the prototype numbers on an unbounded scale (decision 1)', async () => {
    const { settings } = setup();
    expect(DEFAULT_P75_HOURS).toBe(24);
    const read = await readRankingSettings(settings.resolver, me);
    expect(read).toEqual({ weights: DEFAULT_WEIGHTS, defaultP75Hours: 24, sizeBudget: 400, showDrafts: false });
    for (const w of Object.values(DEFAULT_WEIGHTS)) expect(w).toBeGreaterThanOrEqual(0);
    expect(await settings.resolver.get(RANKING_KEYS.age, GLOBAL, me)).toMatchObject({ from: 'default' });
  });
});

describe('Show draft PRs (AC-F02-1.5)', () => {
  it('is a Global boolean, off by default, and a change is reported once for the Activity log', async () => {
    const { settings, changes, registry } = setup();
    expect(registry.get(RANKING_KEYS.showDrafts)).toMatchObject({ globalOnly: true, default: false });
    expect(await showDraftsOf(settings.resolver, me)).toBe(false);
    await settings.set(RANKING_KEYS.showDrafts, GLOBAL, true, me);
    expect(await showDraftsOf(settings.resolver, me)).toBe(true);
    expect((await readRankingSettings(settings.resolver, me)).showDrafts).toBe(true);
    expect(changes).toEqual([expect.objectContaining({ key: RANKING_KEYS.showDrafts, from: undefined, to: true })]);
  });

  it('refuses a value that is not true or false', async () => {
    const { settings } = setup();
    await expect(settings.set(RANKING_KEYS.showDrafts, GLOBAL, 'yes', me)).rejects.toMatchObject({ code: 'invalid-value' });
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
