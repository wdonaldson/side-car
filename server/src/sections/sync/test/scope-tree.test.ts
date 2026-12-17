import type { Principal, ScopeNodeRow, ScopeRef, SourceRow, Ulid } from '@prdash/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSettings, createSettingsRegistry } from '../../settings/index.js';
import { createSqliteSettingsStore, createSqliteSourceStore, openMemoryStorage, type Db } from '../../storage/index.js';
import { createScopeNodeTree } from '../app/scope-tree.js';
import { SYNC_KEYS, registerSyncSettings } from '../domain/settings.js';

// F01 T013 (plan D4): the settings scope tree over `scope_node`. A repo's chain is its parents, its source, then Global; an
// exclusion on an org reaches its repos and one repo can say otherwise; a scope not discovered yet still gets a sensible chain.

const T0 = Date.UTC(2026, 11, 16);
const me: Principal = { id: 'me' as Ulid, kind: 'local' };
const OWNER = 'me';

const source = (id: string, platform: 'github' | 'ado'): SourceRow => ({ id, ownerId: OWNER, platform, baseUrl: `https://${id.split(':')[1]}`, edition: 'x', displayName: id, addedAt: T0, lastDiscoveredAt: T0, access: 'ok' });
const node = (sourceId: string, naturalKey: string, level: ScopeNodeRow['level'], parent: string | null, platformId: string): ScopeNodeRow =>
  ({ naturalKey, sourceId, level, parent, platformId, name: naturalKey.split('/').pop() ?? naturalKey, defaultBranch: null, archived: false, seenAt: T0, access: 'ok' });

const GH = 'gh:github.com';
const ADO = 'ado:dev.azure.com/contoso';
const ref = (level: ScopeRef['level'], key: string): ScopeRef => ({ level, key });

let db: Db;
let path: (scope: ScopeRef) => Promise<ScopeRef[]>;
beforeEach(async () => {
  db = openMemoryStorage();
  const store = createSqliteSourceStore({ db });
  await store.put(source(GH, 'github'));
  await store.put(source(ADO, 'ado'));
  await store.putNodes([
    node(GH, `${GH}/acme`, 'org', null, 'O1'),
    node(GH, `${GH}/acme/api`, 'repo', `${GH}/acme`, 'R1'),
    node(ADO, `${ADO}/Payments`, 'project', null, 'P1'),
    node(ADO, `${ADO}/Payments/ledger`, 'repo', `${ADO}/Payments`, 'R2'),
  ]);
  path = createScopeNodeTree({ sources: store, ownerId: OWNER }).path;
});
afterEach(() => db.close());

describe('the chain from a scope up to Global', () => {
  it('goes repo, org, source, global on GitHub', async () => {
    expect(await path(ref('repo', `${GH}/acme/api`))).toEqual([ref('repo', `${GH}/acme/api`), ref('org', `${GH}/acme`), ref('source', GH), ref('global', 'global')]);
    expect(await path(ref('org', `${GH}/acme`))).toEqual([ref('org', `${GH}/acme`), ref('source', GH), ref('global', 'global')]);
  });

  it('treats an Azure DevOps project as the org level, under a source that already names the organisation', async () => {
    expect(await path(ref('repo', `${ADO}/Payments/ledger`))).toEqual([ref('repo', `${ADO}/Payments/ledger`), ref('org', `${ADO}/Payments`), ref('source', ADO), ref('global', 'global')]);
  });

  it('is short for a source and for Global', async () => {
    expect(await path(ref('source', ADO))).toEqual([ref('source', ADO), ref('global', 'global')]);
    expect(await path(ref('global', 'global'))).toEqual([ref('global', 'global')]);
  });

  it('follows a node that was renamed, because its children moved with it', async () => {
    const store = createSqliteSourceStore({ db });
    await store.putNodes([node(GH, `${GH}/acme-corp`, 'org', null, 'O1'), node(GH, `${GH}/acme-corp/api`, 'repo', `${GH}/acme-corp`, 'R1')]);
    expect((await path(ref('repo', `${GH}/acme-corp/api`))).map((s) => s.key)).toEqual([`${GH}/acme-corp/api`, `${GH}/acme-corp`, GH, 'global']);
  });

  it('gives a scope that has no node yet the chain its key implies, anchored on a real source id', async () => {
    expect(await path(ref('repo', `${GH}/acme/new-repo`))).toEqual([ref('repo', `${GH}/acme/new-repo`), ref('org', `${GH}/acme`), ref('source', GH), ref('global', 'global')]);
    expect(await path(ref('repo', `${ADO}/Other/thing`))).toEqual([ref('repo', `${ADO}/Other/thing`), ref('org', `${ADO}/Other`), ref('source', ADO), ref('global', 'global')]);
    expect(await path(ref('org', `${ADO}/Other`))).toEqual([ref('org', `${ADO}/Other`), ref('source', ADO), ref('global', 'global')]);
  });

  it('does not take another source whose id merely starts the same way', async () => {
    const chain = await path(ref('repo', `${GH}.evil/acme/api`));
    expect(chain.some((s) => s.level === 'source' && s.key === GH)).toBe(false);
  });

  it('gives a scope under no known source the chain the key implies, ending at Global', async () => {
    expect(await path(ref('repo', 'gh:other.test/acme/api'))).toEqual([ref('repo', 'gh:other.test/acme/api'), ref('org', 'gh:other.test/acme'), ref('org', 'gh:other.test'), ref('global', 'global')]);
  });

  it('survives a parent loop in bad data', async () => {
    const store = createSqliteSourceStore({ db });
    await store.putNodes([node(GH, `${GH}/a`, 'org', `${GH}/b`, 'LA'), node(GH, `${GH}/b`, 'org', `${GH}/a`, 'LB')]);
    const chain = await path(ref('org', `${GH}/a`));
    expect(chain.at(-1)).toEqual(ref('global', 'global'));
  });
});

describe('sync.excluded through the tree', () => {
  const setup = async () => {
    const registry = createSettingsRegistry();
    registerSyncSettings(registry);
    let n = 0;
    const settings = createSettings({
      registry, store: createSqliteSettingsStore(db), tree: { path }, clock: { now: () => T0, localDay: () => '2026-12-16' }, ids: { ulid: () => `S${++n}` as Ulid },
    });
    const get = (scope: ScopeRef): Promise<boolean> => settings.resolver.get<boolean>(SYNC_KEYS.excluded, scope, me).then((r) => r.value);
    return { settings, get };
  };

  it('excluding an org excludes its repos, and one repo can be put back', async () => {
    const { settings, get } = await setup();
    const org = ref('org', `${GH}/acme`);
    const api = ref('repo', `${GH}/acme/api`);
    expect(await get(api)).toBe(false);
    await settings.set(SYNC_KEYS.excluded, org, true, me);
    expect(await get(api)).toBe(true);
    expect(await get(ref('repo', `${GH}/acme/brand-new`))).toBe(true); // not discovered yet, still under the org
    await settings.set(SYNC_KEYS.excluded, api, false, me);
    expect(await get(api)).toBe(false);
    expect(await get(ref('repo', `${GH}/acme/brand-new`))).toBe(true);
  });

  it('excluding an Azure DevOps source reaches the repos of its projects, and a project reaches only its own', async () => {
    const { settings, get } = await setup();
    await settings.set(SYNC_KEYS.excluded, ref('org', `${ADO}/Payments`), true, me);
    expect(await get(ref('repo', `${ADO}/Payments/ledger`))).toBe(true);
    expect(await get(ref('repo', `${ADO}/Other/thing`))).toBe(false);
    await settings.set(SYNC_KEYS.excluded, ref('source', ADO), true, me);
    expect(await get(ref('repo', `${ADO}/Other/thing`))).toBe(true);
    expect(await get(ref('repo', `${GH}/acme/api`))).toBe(false);
  });
});
