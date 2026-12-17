import type { Principal, ScopeNodeRow, SourceRow, Ulid } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { createKeyScopeTree, createMemorySettingsStore, createSettings, createSettingsRegistry } from '../../settings/index.js';
import { createExclusions } from '../app/exclusions.js';
import { SYNC_KEYS, registerSyncSettings } from '../domain/settings.js';

// F01 T025 (server half): what the Sources panel shows of each node (excluded or not, set here or inherited, and from where)
// and how a toggle changes it. The state is the `sync.excluded` setting through the cascade, nothing of its own.

const NOW = Date.UTC(2026, 11, 17, 10, 0, 0);
const me: Principal = { id: 'me' as Ulid, kind: 'local' };
const SOURCE = 'gh:git.example.test';
const source = { id: SOURCE, displayName: 'Contoso GitHub' } as unknown as SourceRow;
const node = (name: string, level: ScopeNodeRow['level'], parent: string | null): ScopeNodeRow =>
  ({ naturalKey: `${SOURCE}/${name}`, sourceId: SOURCE, level, parent: parent === null ? null : `${SOURCE}/${parent}`, name: name.split('/').pop() as string, access: 'ok', archived: false }) as unknown as ScopeNodeRow;
const nodes = [node('acme', 'org', null), node('acme/api', 'repo', 'acme'), node('acme/web', 'repo', 'acme'), node('zed', 'org', null), node('zed/tools', 'repo', 'zed')];

function setup() {
  const registry = createSettingsRegistry();
  registerSyncSettings(registry);
  let n = 0;
  const settings = createSettings({ registry, store: createMemorySettingsStore(), tree: createKeyScopeTree(), clock: { now: () => NOW, localDay: () => '2026-12-17' }, ids: { ulid: () => `S${++n}` as Ulid } });
  const sources = { get: (id: string) => Promise.resolve(id === SOURCE ? source : undefined), nodes: (id: string) => Promise.resolve(id === SOURCE ? nodes : []), node: (key: string) => Promise.resolve(nodes.find((x) => x.naturalKey === key)) };
  const exclusions = createExclusions({ settings, principal: me, sources });
  const state = async () => Object.fromEntries([...(await exclusions.describe(source, nodes)).entries()].map(([k, v]) => [k.replace(`${SOURCE}/`, ''), v]));
  return { settings, exclusions, state };
}

describe('what the panel shows of each node', () => {
  it('has nothing excluded to begin with', async () => {
    const { state } = setup();
    expect(Object.values(await state()).every((s) => !s.excluded && !s.own && s.by === undefined)).toBe(true);
  });

  it('shows a repo excluded where it was set, and leaves its neighbours alone', async () => {
    const { exclusions, state } = setup();
    await exclusions.set(SOURCE, `${SOURCE}/acme/api`, true);
    const s = await state();
    expect(s['acme/api']).toEqual({ excluded: true, own: true });
    expect(s['acme/web']).toEqual({ excluded: false, own: false });
    expect(s['acme']).toEqual({ excluded: false, own: false });
  });

  it('shows the repos under an excluded org as excluded by that org', async () => {
    const { exclusions, state } = setup();
    await exclusions.set(SOURCE, `${SOURCE}/acme`, true);
    const s = await state();
    expect(s['acme']).toEqual({ excluded: true, own: true });
    expect(s['acme/api']).toEqual({ excluded: true, own: false, by: { key: `${SOURCE}/acme`, name: 'acme', level: 'org' } });
    expect(s['zed/tools']).toEqual({ excluded: false, own: false });
  });

  it('lets one repo be included again under an excluded org', async () => {
    const { exclusions, state } = setup();
    await exclusions.set(SOURCE, `${SOURCE}/acme`, true);
    await exclusions.set(SOURCE, `${SOURCE}/acme/web`, false);
    const s = await state();
    expect(s['acme/web']).toEqual({ excluded: false, own: true });
    expect(s['acme/api']?.excluded).toBe(true);
  });

  it('names the source when the exclusion was set on the source', async () => {
    const { settings, state } = setup();
    await settings.set(SYNC_KEYS.excluded, { level: 'source', key: SOURCE }, true, me);
    expect((await state())['zed/tools']).toEqual({ excluded: true, own: false, by: { key: SOURCE, name: 'Contoso GitHub', level: 'source' } });
  });
});

describe('a toggle', () => {
  it('excludes, then includes again by dropping the override, leaving nothing stored', async () => {
    const { exclusions, settings, state } = setup();
    const key = `${SOURCE}/acme/api`;
    await exclusions.set(SOURCE, key, true);
    await exclusions.set(SOURCE, key, false);
    expect((await state())['acme/api']).toEqual({ excluded: false, own: false });
    expect(await settings.overrides(me)).toEqual([]);
  });

  it('is idempotent', async () => {
    const { exclusions, state } = setup();
    const key = `${SOURCE}/acme/api`;
    await exclusions.set(SOURCE, key, true);
    await exclusions.set(SOURCE, key, true);
    expect((await state())['acme/api']).toEqual({ excluded: true, own: true });
  });

  it('drops a re-include that the org above no longer makes necessary', async () => {
    const { exclusions, settings } = setup();
    await exclusions.set(SOURCE, `${SOURCE}/acme`, true);
    await exclusions.set(SOURCE, `${SOURCE}/acme/web`, false);
    await exclusions.set(SOURCE, `${SOURCE}/acme`, false);
    await exclusions.set(SOURCE, `${SOURCE}/acme/web`, false);
    expect(await settings.overrides(me)).toEqual([]);
  });

  it('refuses a key that is not a node of the source', async () => {
    const { exclusions } = setup();
    await expect(exclusions.set(SOURCE, `${SOURCE}/nobody/nothing`, true)).rejects.toMatchObject({ code: 'not-found' });
    await expect(exclusions.set('gh:elsewhere', `${SOURCE}/acme`, true)).rejects.toMatchObject({ code: 'not-found' });
  });
});
