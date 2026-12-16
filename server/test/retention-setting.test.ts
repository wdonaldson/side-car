import type { Principal, Ulid } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { ACTIVITY_RETENTION_KEY, DEFAULT_RETENTION_DAYS, registerActivitySettings } from '../src/sections/activity/index.js';
import { createMemoryScopeTree, createMemorySettingsStore, createSettings, createSettingsRegistry, GLOBAL } from '../src/sections/settings/index.js';

// AC-F13-4.4 (F13 is not pulled yet, so no tag): the age entries are pruned at is a setting (30, 90, 180 or 365 days; 180 by default). The prune rule
// itself is tested in the activity section; this is where the two sections meet (activity cannot import settings).

const NOW = Date.UTC(2026, 11, 16, 10, 0, 0);
const me: Principal = { id: 'me' as Ulid, kind: 'local' };

describe('the retention setting', () => {
  function setup() {
    const registry = createSettingsRegistry();
    registerActivitySettings(registry);
    let n = 0;
    const settings = createSettings({ registry, store: createMemorySettingsStore(), tree: createMemoryScopeTree(), clock: { now: () => NOW, localDay: () => '2026-12-16' }, ids: { ulid: () => `S${++n}` as Ulid } });
    return { registry, settings };
  }

  it('is 180 days by default (the data model default for Activity), and 30, 90, 180 or 365 are the choices', async () => {
    const { settings } = setup();
    expect((await settings.resolver.get<number>(ACTIVITY_RETENTION_KEY, GLOBAL, me)).value).toBe(DEFAULT_RETENTION_DAYS);
    expect(DEFAULT_RETENTION_DAYS).toBe(180);
    for (const days of [30, 90, 180, 365]) await settings.set(ACTIVITY_RETENTION_KEY, GLOBAL, days, me);
    await expect(settings.set(ACTIVITY_RETENTION_KEY, GLOBAL, 45, me)).rejects.toThrow(/Expected union value/);
    await expect(settings.set(ACTIVITY_RETENTION_KEY, { level: 'repo', key: 'gh:github.com/acme/api' }, 30, me)).rejects.toThrow(/Global only/);
  });
});
