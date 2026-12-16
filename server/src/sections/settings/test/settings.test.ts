import { Type } from '@sinclair/typebox';
import type { Clock, Ids, Principal, ScopeRef, SettingDefinition, Ulid } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { createMemorySettingsStore } from '../adapters/memory-store.js';
import { createMemoryScopeTree } from '../adapters/memory-scope-tree.js';
import { createSettings, GLOBAL, SettingsError, type Settings } from '../domain/settings.js';
import { createSettingsRegistry } from '../domain/registry.js';

// ADR-0006: scopes form a tree, Global -> source -> org/project -> repo; a value resolves by walking from the repo up
// and taking the first one set; the UI is told where it came from. One resolver, tested once, used everywhere.

const me: Principal = { id: 'me' as Ulid, kind: 'local' };
const other: Principal = { id: 'other' as Ulid, kind: 'local' };
const source: ScopeRef = { level: 'source', key: 'gh:github.com' };
const org: ScopeRef = { level: 'org', key: 'gh:github.com/acme' };
const repo: ScopeRef = { level: 'repo', key: 'gh:github.com/acme/api' };
const repo2: ScopeRef = { level: 'repo', key: 'gh:github.com/acme/web' };
const otherOrg: ScopeRef = { level: 'org', key: 'gh:github.com/globex' };

const def = (over: Partial<SettingDefinition> & { key: string }): SettingDefinition => ({
  schema: Type.Number(), default: 10, minScope: 'repo', globalOnly: false, combine: 'nearest', tab: 'Test', since: '0.1.0', ...over,
});

function setup() {
  const tree = createMemoryScopeTree();
  tree.add(source, GLOBAL);
  tree.add(org, source);
  tree.add(repo, org);
  tree.add(repo2, org);
  tree.add(otherOrg, source);
  const registry = createSettingsRegistry();
  registry.define(def({ key: 'sync.interval' }));
  registry.define(def({ key: 'agent.cap', combine: 'min', default: 100 }));
  registry.define(def({ key: 'storage.root', schema: Type.String(), default: '~/.prdash', globalOnly: true, minScope: 'global' }));
  registry.define(def({ key: 'sync.orgLevel', minScope: 'org' }));
  registry.define(def({ key: 'rules.items', combine: 'merge-by-id', schema: Type.Array(Type.Object({ id: Type.String(), on: Type.Boolean() })), default: [{ id: 'a', on: true }, { id: 'b', on: true }] }));
  const changes: unknown[] = [];
  let n = 0;
  let t = 1_000;
  const clock: Clock = { now: () => (t += 1), localDay: () => '2026-12-16' };
  const ids: Ids = { ulid: () => `S${++n}` as Ulid };
  const settings: Settings = createSettings({ registry, store: createMemorySettingsStore(), tree, clock, ids, onChange: (c) => void changes.push(c) });
  return { settings, registry, changes, tree };
}

describe('the registry', () => {
  it('refuses a duplicate key, a default that fails its own schema, a malformed key, and a global-only key below Global', () => {
    const { registry } = setup();
    expect(() => registry.define(def({ key: 'sync.interval' }))).toThrow(/already defined/);
    expect(() => registry.define(def({ key: 'x.bad', default: 'text' }))).toThrow(/default.*schema/);
    expect(() => registry.define(def({ key: 'nodots' }))).toThrow(/<section>\.<name>/);
    expect(() => registry.define(def({ key: 'x.g', globalOnly: true, minScope: 'repo' }))).toThrow(/global-only/);
  });

  it('lists and finds definitions', () => {
    const { registry } = setup();
    expect(registry.get('sync.interval')?.default).toBe(10);
    expect(registry.get('nope.nope')).toBeUndefined();
    expect(registry.list().map((d) => d.key)).toContain('storage.root');
  });
});

describe('the cascade: nearest wins, with provenance', () => {
  it('returns the default, from "default", when nothing is set', async () => {
    const { settings } = setup();
    expect(await settings.resolver.get('sync.interval', repo, me)).toEqual({ value: 10, from: 'default', layer: 'default' });
  });

  it('takes a Global value for every scope below it', async () => {
    const { settings } = setup();
    await settings.set('sync.interval', GLOBAL, 60, me);
    for (const scope of [GLOBAL, source, org, repo]) expect(await settings.resolver.get('sync.interval', scope, me)).toEqual({ value: 60, from: GLOBAL, layer: 'global' });
  });

  it('lets source, org and repo each override the one above, and says which one won', async () => {
    const { settings } = setup();
    await settings.set('sync.interval', GLOBAL, 60, me);
    await settings.set('sync.interval', source, 50, me);
    expect(await settings.resolver.get('sync.interval', repo, me)).toEqual({ value: 50, from: source, layer: 'source' });
    await settings.set('sync.interval', org, 40, me);
    expect(await settings.resolver.get('sync.interval', repo, me)).toEqual({ value: 40, from: org, layer: 'org' });
    await settings.set('sync.interval', repo, 30, me);
    expect(await settings.resolver.get('sync.interval', repo, me)).toEqual({ value: 30, from: repo, layer: 'repo' });
    // siblings and other branches are untouched
    expect(await settings.resolver.get('sync.interval', repo2, me)).toMatchObject({ value: 40, from: org });
    expect(await settings.resolver.get('sync.interval', otherOrg, me)).toMatchObject({ value: 50, from: source });
  });

  it('explains every layer, nearest first, ending with the default', async () => {
    const { settings } = setup();
    await settings.set('sync.interval', GLOBAL, 60, me);
    await settings.set('sync.interval', repo, 30, me);
    expect(await settings.resolver.explain('sync.interval', repo, me)).toEqual([
      { value: 30, from: repo, layer: 'repo' },
      { value: 60, from: GLOBAL, layer: 'global' },
      { value: 10, from: 'default', layer: 'default' },
    ]);
  });

  it('resets an override: the value falls back to the layer above', async () => {
    const { settings } = setup();
    await settings.set('sync.interval', GLOBAL, 60, me);
    await settings.set('sync.interval', repo, 30, me);
    expect(await settings.reset('sync.interval', repo, me)).toBe(true);
    expect(await settings.resolver.get('sync.interval', repo, me)).toMatchObject({ value: 60, from: GLOBAL });
    expect(await settings.reset('sync.interval', repo, me)).toBe(false);
  });

  it('keeps each owner\'s settings apart (G17)', async () => {
    const { settings } = setup();
    await settings.set('sync.interval', GLOBAL, 60, me);
    expect(await settings.resolver.get('sync.interval', repo, other)).toMatchObject({ value: 10, from: 'default' });
  });

  it('treats a scope the tree does not know as a direct child of Global', async () => {
    const { settings } = setup();
    await settings.set('sync.interval', GLOBAL, 60, me);
    expect(await settings.resolver.get('sync.interval', { level: 'repo', key: 'gh:unknown/x' }, me)).toMatchObject({ value: 60, from: GLOBAL });
  });
});

describe('what may be set where', () => {
  it('validates against the schema and says which key', async () => {
    const { settings } = setup();
    await expect(settings.set('sync.interval', GLOBAL, 'soon', me)).rejects.toMatchObject({ code: 'invalid-value', message: expect.stringContaining('sync.interval') });
    await expect(settings.set('nope.nope', GLOBAL, 1, me)).rejects.toMatchObject({ code: 'unknown-key' });
    await expect(settings.resolver.get('nope.nope', GLOBAL, me)).rejects.toBeInstanceOf(SettingsError);
  });

  it('refuses an override below the key\'s lowest allowed scope, and for a global-only key anywhere but Global', async () => {
    const { settings } = setup();
    await expect(settings.set('sync.orgLevel', repo, 5, me)).rejects.toMatchObject({ code: 'scope-not-allowed' });
    await expect(settings.set('sync.orgLevel', org, 5, me)).resolves.toBeUndefined();
    await expect(settings.set('storage.root', source, '/x', me)).rejects.toMatchObject({ code: 'scope-not-allowed' });
    await settings.set('storage.root', GLOBAL, '/data', me);
    expect(await settings.resolver.get('storage.root', repo, me)).toMatchObject({ value: '/data', from: GLOBAL });
  });
});

describe('combining along the path', () => {
  it('"min": a lower scope can lower a cap, never raise it (ADR-0015)', async () => {
    const { settings } = setup();
    await settings.set('agent.cap', GLOBAL, 50, me);
    await settings.set('agent.cap', org, 20, me);
    await settings.set('agent.cap', repo, 80, me); // tries to raise
    expect(await settings.resolver.get('agent.cap', repo, me)).toEqual({ value: 20, from: org, layer: 'org' });
    expect(await settings.resolver.get('agent.cap', otherOrg, me)).toEqual({ value: 50, from: GLOBAL, layer: 'global' });
    expect(await settings.resolver.get('agent.cap', { level: 'global', key: 'global' }, me)).toMatchObject({ value: 50 });
  });

  it('"min" (#196): the default applies only when no scope on the path sets the key; a Global above the default counts', async () => {
    const { settings } = setup();
    // default 100, nothing set
    expect(await settings.resolver.get('agent.cap', repo, me)).toEqual({ value: 100, from: 'default', layer: 'default' });
    // only Global, above the default
    await settings.set('agent.cap', GLOBAL, 200, me);
    expect(await settings.resolver.get('agent.cap', repo, me)).toEqual({ value: 200, from: GLOBAL, layer: 'global' });
    // Global 200 and a repo 150: the smaller of what is set
    await settings.set('agent.cap', repo, 150, me);
    expect(await settings.resolver.get('agent.cap', repo, me)).toEqual({ value: 150, from: repo, layer: 'repo' });
    // a repo value above Global is still no raise, and a sibling still sees Global
    await settings.set('agent.cap', org, 300, me);
    expect(await settings.resolver.get('agent.cap', repo2, me)).toEqual({ value: 200, from: GLOBAL, layer: 'global' });
  });

  it('"min" (#196): register default 10, set Global 20 and repo 15, expect 15; only Global 20, expect 20', async () => {
    const { settings, registry } = setup();
    registry.define(def({ key: 'agent.small', combine: 'min', default: 10 }));
    await settings.set('agent.small', GLOBAL, 20, me);
    expect((await settings.resolver.get('agent.small', repo, me)).value).toBe(20);
    await settings.set('agent.small', repo, 15, me);
    expect((await settings.resolver.get('agent.small', repo, me)).value).toBe(15);
  });

  it('"merge-by-id": a collection merges per item, the nearest scope winning each item', async () => {
    const { settings } = setup();
    await settings.set('rules.items', org, { id: 'a', on: false }, me, 'a');
    await settings.set('rules.items', repo, { id: 'c', on: true }, me, 'c');
    const got = await settings.resolver.get<{ id: string; on: boolean }[]>('rules.items', repo, me);
    expect(got.value).toEqual([{ id: 'a', on: false }, { id: 'b', on: true }, { id: 'c', on: true }]);
    expect(got.from).toEqual(repo);
    expect((await settings.resolver.get<{ id: string }[]>('rules.items', repo2, me)).value).toEqual([{ id: 'a', on: false }, { id: 'b', on: true }]);
    await expect(settings.set('rules.items', org, { id: 'a', on: 'yes' }, me, 'a')).rejects.toMatchObject({ code: 'invalid-value' });
    await expect(settings.set('rules.items', org, { id: 'a', on: true }, me)).rejects.toMatchObject({ code: 'invalid-value' }); // needs the item id
  });
});

describe('overrides shown in the scope tree, and change notices', () => {
  it('lists every override the owner has, with where and when', async () => {
    const { settings } = setup();
    await settings.set('sync.interval', GLOBAL, 60, me);
    await settings.set('sync.interval', repo, 30, me);
    await settings.set('sync.interval', org, 99, other);
    const rows = await settings.overrides(me);
    expect(rows.map((r) => [r.scope.level, r.key, r.value])).toEqual([['global', 'sync.interval', 60], ['repo', 'sync.interval', 30]]);
    expect(rows[0]).toMatchObject({ updatedBy: 'me' });
  });

  it('tells the composition root about each change, so it can write an Activity entry', async () => {
    const { settings, changes } = setup();
    await settings.set('sync.interval', GLOBAL, 60, me);
    await settings.set('sync.interval', GLOBAL, 45, me);
    await settings.reset('sync.interval', GLOBAL, me);
    expect(changes).toEqual([
      { key: 'sync.interval', scope: GLOBAL, from: undefined, to: 60, who: me },
      { key: 'sync.interval', scope: GLOBAL, from: 60, to: 45, who: me },
      { key: 'sync.interval', scope: GLOBAL, from: 45, to: undefined, who: me },
    ]);
  });
});
