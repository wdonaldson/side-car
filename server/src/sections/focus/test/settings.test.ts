import type { Clock, Ids, Principal, ScopeRef, Ulid } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { createMemoryScopeTree, createMemorySettingsStore, createSettings, createSettingsRegistry, GLOBAL, SettingsError } from '../../settings/index.js';
import { FOCUS_DEFAULTS, FOCUS_KEYS, readFocusSettings, registerFocusSettings } from '../app/settings.js';

// T004, AC-F03-1.3 and AC-F03-6.5: the three Focus settings are Global, bounded, and read only through the resolver.

const me: Principal = { id: 'me' as Ulid, kind: 'local' };
const repo: ScopeRef = { level: 'repo', key: 'gh:github.com/contoso/api' };

function setup() {
  const tree = createMemoryScopeTree();
  const source: ScopeRef = { level: 'source', key: 'gh:github.com' };
  const org: ScopeRef = { level: 'org', key: 'gh:github.com/contoso' };
  tree.add(source, GLOBAL);
  tree.add(org, source);
  tree.add(repo, org);
  const registry = createSettingsRegistry();
  registerFocusSettings(registry);
  let n = 0;
  const clock: Clock = { now: () => 5, localDay: () => '2026-12-17' };
  const ids: Ids = { ulid: () => `F${++n}` as Ulid };
  return { settings: createSettings({ registry, store: createMemorySettingsStore(), tree, clock, ids }), registry };
}

describe('the keys', () => {
  it('registers three, each named focus.<name>, with the defaults the spec names', () => {
    const { registry } = setup();
    expect(Object.values(FOCUS_KEYS).sort()).toEqual(['focus.criticalWarnAt', 'focus.morningHour', 'focus.reviewSlotCap']);
    for (const k of Object.values(FOCUS_KEYS)) expect(registry.get(k)).toBeDefined();
    expect(FOCUS_DEFAULTS).toEqual({ criticalWarnAt: 5, reviewSlotCap: 5, morningHour: 9 });
  });

  it('reads the defaults through the resolver before anyone sets anything', async () => {
    const { settings } = setup();
    expect(await readFocusSettings(settings.resolver, me)).toEqual({ criticalWarnAt: 5, reviewSlotCap: 5, morningHour: 9 });
  });
});

describe('the bounds', () => {
  const edges: Array<[keyof typeof FOCUS_KEYS, number, number]> = [['criticalWarnAt', 1, 50], ['reviewSlotCap', 1, 20], ['morningHour', 0, 23]];
  for (const [name, min, max] of edges) {
    it(`${FOCUS_KEYS[name]} takes ${min} to ${max} as whole numbers, and nothing else`, async () => {
      const { settings } = setup();
      await settings.set(FOCUS_KEYS[name], GLOBAL, min, me);
      await settings.set(FOCUS_KEYS[name], GLOBAL, max, me);
      expect((await readFocusSettings(settings.resolver, me))[name]).toBe(max);
      for (const bad of [min - 1, max + 1, 2.5, '3', null, Number.NaN]) {
        await expect(settings.set(FOCUS_KEYS[name], GLOBAL, bad, me), String(bad)).rejects.toBeInstanceOf(SettingsError);
      }
    });
  }
});

describe('the scope', () => {
  it('are personal choices: a repo cannot set them, only Global', async () => {
    const { settings } = setup();
    for (const key of Object.values(FOCUS_KEYS)) await expect(settings.set(key, repo, 3, me)).rejects.toBeInstanceOf(SettingsError);
  });
});
