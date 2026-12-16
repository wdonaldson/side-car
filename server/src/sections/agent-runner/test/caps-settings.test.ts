import type { Clock, Ids, Principal, ScopeRef, Ulid } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { createKeyScopeTree, createMemorySettingsStore, createSettings, createSettingsRegistry, GLOBAL } from '../../settings/index.js';
import { BREAKER_FAILURES_KEY, CAP_DEFAULTS, CAP_SETTING_KEYS, createCapsCache, registerAgentRunnerSettings, resolvePathCaps } from '../domain/caps-settings.js';
import { CAP_KEYS, combineCaps } from '../domain/cost.js';

// ADR-0015 and owner decisions 10 and 22: caps are settings keys that combine by minimum along the scope path, with the
// placeholder defaults from the owner's list ($5 a day, $1 a run, 20 runs a day, 6 an hour, 3 per PR a day, 25 turns,
// 10 minutes, concurrency 1); a lower scope may tighten a cap, never raise it.

const me: Principal = { id: 'me' as Ulid, kind: 'local' };
const USD = 1_000_000;
const source: ScopeRef = { level: 'source', key: 'gh:github.com' };
const org: ScopeRef = { level: 'org', key: 'gh:github.com/acme' };
const repo: ScopeRef = { level: 'repo', key: 'gh:github.com/acme/api' };
const scope = { source: 'gh:github.com', repo: 'acme/api' };

function setup() {
  const registry = createSettingsRegistry();
  registerAgentRunnerSettings(registry);
  let n = 0;
  const clock: Clock = { now: () => 1, localDay: () => '2026-03-02' };
  const ids: Ids = { ulid: () => `S${++n}` as Ulid };
  const settings = createSettings({ registry, store: createMemorySettingsStore(), tree: createKeyScopeTree(), clock, ids });
  return { registry, settings };
}

describe('the cap settings', () => {
  it('register one key per cap, with the owner’s placeholder defaults', () => {
    const { registry } = setup();
    expect(Object.keys(CAP_SETTING_KEYS).sort()).toEqual([...CAP_KEYS].sort());
    for (const key of CAP_KEYS) {
      const def = registry.get(CAP_SETTING_KEYS[key]);
      expect(def, key).toMatchObject({ combine: 'min', minScope: 'repo', globalOnly: false, default: CAP_DEFAULTS[key] });
    }
    expect(CAP_DEFAULTS).toEqual({ dailyMicros: 5 * USD, perRunMicros: 1 * USD, runsPerDay: 20, runsPerHour: 6, runsPerPrPerDay: 3, concurrency: 1, maxTurns: 25, wallMs: 600_000 });
    expect(registry.get(BREAKER_FAILURES_KEY)).toMatchObject({ default: 3, globalOnly: true });
  });

  it('refuse a negative, fractional or non-number cap', async () => {
    const { settings } = setup();
    for (const bad of [-1, 1.5, '5', null]) await expect(settings.set(CAP_SETTING_KEYS.runsPerDay, GLOBAL, bad, me)).rejects.toThrow(/Setting "agent-runner.runsPerDay"/);
  });

  it('resolve to the defaults at Global when nothing is set', async () => {
    const { settings } = setup();
    const caps = await resolvePathCaps(settings.resolver, me, scope);
    expect(caps).toEqual({ global: CAP_DEFAULTS });
    expect(combineCaps(caps).dailyMicros).toMatchObject({ value: 5 * USD, scope: 'global' });
  });

  it('keep a Global override as the Global cap, and a lower scope’s as that scope’s own', async () => {
    const { settings } = setup();
    await settings.set(CAP_SETTING_KEYS.dailyMicros, GLOBAL, 8 * USD, me);
    await settings.set(CAP_SETTING_KEYS.dailyMicros, source, 6 * USD, me);
    await settings.set(CAP_SETTING_KEYS.runsPerDay, org, 4, me);
    await settings.set(CAP_SETTING_KEYS.runsPerDay, repo, 2, me);
    await settings.set(CAP_SETTING_KEYS.perRunMicros, repo, 0.5 * USD, me);
    const caps = await resolvePathCaps(settings.resolver, me, scope);
    expect(caps.global).toMatchObject({ dailyMicros: 8 * USD, runsPerDay: CAP_DEFAULTS.runsPerDay, perRunMicros: CAP_DEFAULTS.perRunMicros });
    expect(caps.source).toEqual({ dailyMicros: 6 * USD });
    expect(caps.project).toEqual({ runsPerDay: 4 });
    expect(caps.repo).toEqual({ runsPerDay: 2, perRunMicros: 0.5 * USD });
    const effective = combineCaps(caps);
    expect(effective.dailyMicros).toMatchObject({ value: 6 * USD, scope: 'source' });
    expect(effective.runsPerDay).toMatchObject({ value: 2, scope: 'repo' });
  });

  it('never let a lower scope raise a cap: the raise is reported as ignored', async () => {
    const { settings } = setup();
    await settings.set(CAP_SETTING_KEYS.runsPerHour, repo, 50, me);
    const effective = combineCaps(await resolvePathCaps(settings.resolver, me, scope));
    expect(effective.runsPerHour).toMatchObject({ value: 6, scope: 'global', ignored: [{ scope: 'repo', value: 50 }] });
  });
});

describe('the caps cache', () => {
  it('answers capsFor only for scopes it was prepared with, so the synchronous admission never reads a stale or missing answer', async () => {
    const { settings } = setup();
    const cache = createCapsCache((s) => resolvePathCaps(settings.resolver, me, s));
    expect(cache.ready(scope)).toBe(false);
    expect(() => cache.capsFor(scope)).toThrow(/not read yet/);
    await cache.prepare([scope, scope, { source: 'gh:github.com', repo: 'acme/web' }]);
    expect(cache.ready(scope)).toBe(true);
    expect(cache.capsFor(scope)).toEqual({ global: CAP_DEFAULTS });
  });

  it('is rebuilt on each prepare, so a changed setting applies to the next pass and an old scope is forgotten', async () => {
    const { settings } = setup();
    const cache = createCapsCache((s) => resolvePathCaps(settings.resolver, me, s));
    await cache.prepare([scope]);
    await settings.set(CAP_SETTING_KEYS.runsPerDay, GLOBAL, 7, me);
    expect(cache.capsFor(scope).global.runsPerDay).toBe(20);
    await cache.prepare([{ source: 'gh:github.com', repo: 'acme/web' }]);
    expect(cache.ready(scope)).toBe(false);
    await cache.prepare([scope]);
    expect(cache.capsFor(scope).global.runsPerDay).toBe(7);
  });
});
