import type { Clock, Criterion, Ids, Principal, ScopeRef, Ulid } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { GLOBAL, createMemoryScopeTree, createMemorySettingsStore, createSettings, createSettingsRegistry, SettingsError } from '../../settings/index.js';
import { loadBuiltinPack } from '../app/builtin.js';
import { CRITERIA_KEY, overrideProblems, registerCriteriaSettings, resolveCriteria } from '../app/settings.js';
import { createCriteriaEngine } from './internal.js';
import { criterion } from './helpers.js';

// F17 T008 (AC-F17-1.2): criteria are a settings collection; a repo override applies to that repo only.

const me: Principal = { id: 'me' as Ulid, kind: 'local' };
const source: ScopeRef = { level: 'source', key: 'gh:github.com' };
const org: ScopeRef = { level: 'org', key: 'gh:github.com/acme' };
const repoA: ScopeRef = { level: 'repo', key: 'gh:github.com/acme/api' };
const repoB: ScopeRef = { level: 'repo', key: 'gh:github.com/acme/web' };
const builtin = loadBuiltinPack();
const engine = createCriteriaEngine();

function setup() {
  const tree = createMemoryScopeTree();
  tree.add(source, GLOBAL);
  tree.add(org, source);
  tree.add(repoA, org);
  tree.add(repoB, org);
  const registry = createSettingsRegistry();
  registerCriteriaSettings(registry, builtin);
  let n = 0;
  let t = 1000;
  const clock: Clock = { now: () => (t += 1), localDay: () => '2026-12-17' };
  const ids: Ids = { ulid: () => `S${++n}` as Ulid };
  const settings = createSettings({ registry, store: createMemorySettingsStore(), tree, clock, ids });
  const resolve = (scope: ScopeRef) => resolveCriteria({ resolver: settings.resolver, validate: (c) => engine.validate(c) }, scope, me);
  return { settings, registry, resolve };
}
const get = async (resolve: (s: ScopeRef) => ReturnType<typeof resolveCriteria>, scope: ScopeRef, id: string) => (await resolve(scope)).find((r) => r.criterion.id === id);
const base = (id: string): Criterion => builtin.criteria.find((c) => c.id === id) as Criterion;

describe('the pack that is the default', () => {
  it('loads and validates the built-in pack, and says why when it is not valid', () => {
    expect(builtin.criteria.length).toBe(49);
    expect(() => loadBuiltinPack(new URL('./fixtures/bad-pack.json', import.meta.url).pathname)).toThrow(/not valid.*view\.bad.*gone\.fact/s);
  });

  it('registers one key, merge-by-id, settable down to a repo, in the Views and criteria tab', () => {
    const { registry } = setup();
    expect(registry.get(CRITERIA_KEY)).toMatchObject({ combine: 'merge-by-id', minScope: 'repo', globalOnly: false, tab: 'Views and criteria' });
    expect(() => registerCriteriaSettings(registry, builtin)).toThrow(/already defined/);
  });

  it('refuses an item whose envelope is wrong when it is saved', async () => {
    const { settings } = setup();
    await expect(settings.set(CRITERIA_KEY, GLOBAL, { ...base('view.github'), id: 'Bad Id' }, me, 'Bad Id')).rejects.toThrow(SettingsError);
    await expect(settings.set(CRITERIA_KEY, GLOBAL, { ...base('view.github'), kind: 'post-it' }, me, 'view.github')).rejects.toThrow(SettingsError);
  });
});

describe('resolveCriteria', () => {
  it('returns the built-in pack, from default, when nothing is stored', async () => {
    const { resolve } = setup();
    const all = await resolve(repoA);
    expect(all).toHaveLength(49);
    expect(all.every((r) => r.from === 'default' && r.issues.length === 0 && r.overriddenAt.length === 0)).toBe(true);
    expect(all.find((r) => r.criterion.id === 'risk.high')?.criterion).toEqual(base('risk.high'));
  });

  it('applies a repo override of a parameter to that repo and to no other', async () => {
    const { settings, resolve } = setup();
    const high = base('risk.high');
    const paths = { ...high.params?.['paths'], default: ['**/billing/**'] } as NonNullable<Criterion['params']>[string];
    await settings.set(CRITERIA_KEY, repoA, { ...high, version: 2, params: { paths } }, me, 'risk.high');
    const a = await get(resolve, repoA, 'risk.high');
    const b = await get(resolve, repoB, 'risk.high');
    expect(a?.criterion.params?.['paths']?.default).toEqual(['**/billing/**']);
    expect(a?.from).toEqual(repoA);
    expect(a?.overriddenAt).toEqual([repoA]);
    expect(b?.criterion.params?.['paths']?.default).toEqual(high.params?.['paths']?.default);
    expect(b?.from).toBe('default');
    // the engine reads what resolves: the same snapshot is high risk in one repo and not in the other
    const rule = (r: typeof a) => engine.compile((r as NonNullable<typeof a>).criterion, GLOBAL);
    const snap = { get: (id: string) => (id === 'files' ? [{ 'file.path': 'services/billing/x.ts' }] : id === 'content.ciConfigChanged' || id === 'content.newInstallScripts' ? false : 'unknown') } as never;
    expect(rule(a).eval(snap)).toBe(true);
    expect(rule(b).eval(snap)).toBe(false);
  });

  it('lets a repo turn a criterion off, and shows where the off came from', async () => {
    const { settings, resolve } = setup();
    await settings.set(CRITERIA_KEY, repoA, { ...base('view.github'), enabled: false, version: 2 }, me, 'view.github');
    expect((await get(resolve, repoA, 'view.github'))?.criterion.enabled).toBe(false);
    expect((await get(resolve, repoB, 'view.github'))?.criterion.enabled).toBe(true);
  });

  it('takes a Global edit for every repo, and a nearer override only for enabled and params', async () => {
    const { settings, resolve } = setup();
    await settings.set(CRITERIA_KEY, GLOBAL, { ...base('view.past-p75-wait'), label: 'Slow', version: 2 }, me, 'view.past-p75-wait');
    expect((await get(resolve, repoB, 'view.past-p75-wait'))?.criterion).toMatchObject({ label: 'Slow', version: 3 });
    await settings.set(CRITERIA_KEY, org, { ...base('view.past-p75-wait'), label: 'Slow', version: 2, enabled: false }, me, 'view.past-p75-wait');
    const r = await get(resolve, repoA, 'view.past-p75-wait');
    expect(r?.criterion).toMatchObject({ label: 'Slow', enabled: false, version: 5 });
  });

  it('refuses to let a repo change the logic: the row is ignored and the reason is returned', async () => {
    const { settings, resolve } = setup();
    const changed = { ...base('view.github'), version: 2, when: { fact: 'platform', op: 'eq', value: 'ado' } };
    await settings.set(CRITERIA_KEY, repoA, changed, me, 'view.github');
    const r = await get(resolve, repoA, 'view.github');
    expect(r?.criterion.when).toEqual(base('view.github').when);
    expect(r?.issues.map((i) => i.path)).toEqual(['when']);
    expect(r?.issues[0]?.message).toMatch(/only whether view\.github is on and its parameters/);
    expect(r?.criterion.enabled).toBe(false);
  });

  it('gives a new version for any change at any layer, so a compiled criterion is never stale', async () => {
    const { settings, resolve } = setup();
    const versions: number[] = [(await get(resolve, repoA, 'risk.high'))?.criterion.version as number];
    const high = base('risk.high');
    await settings.set(CRITERIA_KEY, repoA, { ...high, version: 2, enabled: false }, me, 'risk.high');
    versions.push((await get(resolve, repoA, 'risk.high'))?.criterion.version as number);
    await settings.set(CRITERIA_KEY, GLOBAL, { ...high, version: 2, label: 'High risk' }, me, 'risk.high');
    versions.push((await get(resolve, repoA, 'risk.high'))?.criterion.version as number);
    await settings.set(CRITERIA_KEY, repoA, { ...high, label: 'High risk', version: 3, enabled: true }, me, 'risk.high');
    versions.push((await get(resolve, repoA, 'risk.high'))?.criterion.version as number);
    expect(versions).toEqual([1, 3, 5, 6]);
    expect(new Set(versions).size).toBe(4);
  });

  it('carries a custom criterion that only one repo has', async () => {
    const { settings, resolve } = setup();
    const mine = criterion({ fact: 'size.linesChanged', op: 'lte', value: 10 }, { id: 'view.custom.tiny', label: 'Tiny', group: 'Custom', then: { section: 'my-queue' } });
    await settings.set(CRITERIA_KEY, repoA, mine, me, 'view.custom.tiny');
    expect((await get(resolve, repoA, 'view.custom.tiny'))?.from).toEqual(repoA);
    expect(await get(resolve, repoB, 'view.custom.tiny')).toBeUndefined();
    expect((await resolve(repoA)).length).toBe(50);
  });

  it('returns a stored criterion that no longer validates disabled, with its reasons, and keeps the rest', async () => {
    const { settings, resolve } = setup();
    const broken = criterion({ fact: 'gone.fact', op: 'eq', value: 1 }, { id: 'view.custom.old', label: 'Old', then: { section: 'my-queue' } });
    await settings.set(CRITERIA_KEY, GLOBAL, broken, me, 'view.custom.old');
    const all = await resolve(repoA);
    const r = all.find((x) => x.criterion.id === 'view.custom.old');
    expect(r?.criterion.enabled).toBe(false);
    expect(r?.issues.length).toBeGreaterThan(0);
    expect(all.filter((x) => x.issues.length === 0)).toHaveLength(49);
  });

  it('is per owner: another principal sees the defaults', async () => {
    const { settings, resolve } = setup();
    await settings.set(CRITERIA_KEY, GLOBAL, { ...base('view.github'), version: 2, label: 'Mine' }, me, 'view.github');
    const other = await resolveCriteria({ resolver: settings.resolver, validate: (c) => engine.validate(c) }, repoA, { id: 'other' as Ulid, kind: 'local' });
    expect(other.find((r) => r.criterion.id === 'view.github')?.criterion.label).not.toBe('Mine');
    expect((await get(resolve, repoA, 'view.github'))?.criterion.label).toBe('Mine');
  });
});

describe('overrideProblems', () => {
  const high = base('risk.high');
  it('allows a changed enabled and a changed parameter value', () => {
    const paths = { ...high.params?.['paths'], default: ['x/**'] } as NonNullable<Criterion['params']>[string];
    expect(overrideProblems(high, { ...high, enabled: false, params: { paths } })).toEqual([]);
  });
  it('refuses a changed when, kind, then, an added parameter and a changed parameter type', () => {
    expect(overrideProblems(high, { ...high, when: { fact: 'isDraft', op: 'eq', value: true } }).map((i) => i.path)).toEqual(['when']);
    expect(overrideProblems(high, { ...high, kind: 'view' }).map((i) => i.path)).toContain('kind');
    expect(overrideProblems(high, { ...high, params: { ...high.params, extra: { type: 'integer', default: 1 } } }).map((i) => i.path)).toEqual(['params']);
    const paths = { ...high.params?.['paths'], type: 'string' } as NonNullable<Criterion['params']>[string];
    expect(overrideProblems(high, { ...high, params: { paths } }).map((i) => i.path)).toEqual(['params.paths']);
  });
});
