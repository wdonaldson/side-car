/* eslint-disable @typescript-eslint/no-explicit-any */
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { ApiError, createApiClient, type SourceView } from '@prdash/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createAdoConnector, createGithubConnector } from '../src/sections/connectors/index.js';
import { createSqliteSourceIdentityStore, createSqliteSourceStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db } from '../src/sections/storage/index.js';
import { createMemorySettingsStore, createSettings, createSettingsRegistry } from '../src/sections/settings/index.js';
import { SYNC_KEYS, adoPlatform, createExclusions, createScopeNodeTree, createSourcesService, githubPlatform, registerSyncSettings, type SourceCredentials } from '../src/sections/sync/index.js';

// F01 T013 over the wire: the Sources routes, with the real GitHub connector against the mock GitHub (Enterprise Server layout,
// so the mock's own address is the host). Add, list, rediscover and remove, and that nothing in a reply or the database is a token.

const TOKEN = 'mock-token-priya';
const ADO_TOKEN = 'mock-ado-pat-tomas';
const OWNER = 'owner-1';

let mock: MockGithub;
let adoMock: MockAdo | undefined;
let db: Db;
let app: FastifyInstance;
let hasCredential = true;
let settings: ReturnType<typeof createSettings>;
let adoBase = '';
let now = Date.UTC(2026, 2, 2, 10);

const scenario = (tweak: (s: any) => void = () => undefined): unknown => {
  const s = JSON.parse(JSON.stringify(loadScenario('default'))) as any;
  tweak(s);
  return s;
};

async function start(s: unknown = scenario(), withAdo = false): Promise<string> {
  mock = await createMockGithub({ scenario: s, logDestination: memoryDestination() });
  const url = await mock.listen(0);
  if (withAdo) adoMock = await createMockAdo({ scenario: s, flavor: 'services', logDestination: memoryDestination() });
  const adoUrl = adoMock === undefined ? '' : await adoMock.listen(0);
  adoBase = `${adoUrl}/contoso`;
  db = openMemoryStorage();
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: () => now, ulid: () => 'ULID' as never, localDay: () => '2026-03-02' });
  const logs = createLoggerFactory({ destination: memoryDestination(), level: 'debug' });
  const credentials: SourceCredentials = {
    tokenSource: (src) => (hasCredential ? { getToken: () => Promise.resolve(new Secret(src.sourceId.startsWith('ado:') ? ADO_TOKEN : TOKEN)) } : undefined),
  };
  const sourceStore = createSqliteSourceStore({ db });
  const registryOfSettings = createSettingsRegistry();
  registerSyncSettings(registryOfSettings);
  const me = { id: OWNER as never, kind: 'local' as const };
  settings = createSettings({ registry: registryOfSettings, store: createMemorySettingsStore(), tree: createScopeNodeTree({ sources: sourceStore, ownerId: OWNER }), clock: { now: () => now, localDay: () => '2026-03-02' }, ids: { ulid: () => `S${now}${Math.random()}` as never } });
  const exclusions = createExclusions({ settings, principal: me, sources: sourceStore });
  app = await buildApp({
    token: 'launch-token-0123456789',
    webRoot: '/nonexistent-web-root',
    sources: {
      exclusions,
      sources: createSourcesService({
        stores: { sources: createSqliteSourceStore({ db }), identities: createSqliteSourceIdentityStore({ db }) },
        unitOfWork: registry.forSection('sync'),
        connectors: { list: () => [createGithubConnector({ logs }), createAdoConnector({ logs })] },
        platforms: [githubPlatform, adoPlatform],
        credentials,
        ownerId: OWNER,
        now: () => now,
      }),
    },
  });
  return url;
}

const client = (): ReturnType<typeof createApiClient> =>
  createApiClient({
    fetch: (async (url: string, init?: RequestInit) => {
      const res = await app.inject({
        method: (init?.method ?? 'GET') as 'GET' | 'POST', url, headers: { ...(init?.headers as Record<string, string> | undefined), cookie: 'prdash_token_80=launch-token-0123456789' },
        ...(typeof init?.body === 'string' ? { payload: init.body } : {}),
      });
      return new Response(res.body, { status: res.statusCode });
    }) as typeof fetch,
  });

beforeEach(() => { hasCredential = true; now = Date.UTC(2026, 2, 2, 10); });
afterEach(async () => {
  await app.close();
  await mock.close();
  await adoMock?.close();
  adoMock = undefined;
  db.close();
});

const names = (s: SourceView, level: 'org' | 'repo'): string[] => s.nodes.filter((n) => n.level === level).map((n) => n.name).sort();

describe('Settings → Sources routes', () => {
  it('adds a GitHub and an Azure DevOps source and lists their organisations, projects and repositories within 30 seconds @AC-F01-1.1', async () => {
    const url = await start(scenario(), true);
    const api = client();
    const began = Date.now();
    const gh = await api.addSource({ platform: 'github', edition: 'ghes', url });
    const ado = await api.addSource({ platform: 'ado', edition: 'ado-services', url: adoBase });
    const { sources } = await api.sources();
    expect(Date.now() - began).toBeLessThan(30_000);

    expect(sources.map((s) => s.platform).sort()).toEqual(['ado', 'github']);
    expect(names(gh, 'org')).toContain('contoso');
    expect(names(gh, 'repo')).toEqual(expect.arrayContaining(['web-app', 'billing-api']));
    expect(ado.nodes.filter((n) => n.level === 'project').map((n) => n.name)).toEqual(expect.arrayContaining(['Billing Platform']));
    expect(ado.nodes.filter((n) => n.level === 'repo').length).toBeGreaterThan(0);
    expect(ado.id).toMatch(/^ado:127\.0\.0\.1:\d+\/contoso$/);
    for (const node of ado.nodes.filter((n) => n.level === 'repo')) expect(node.key.startsWith(`${ado.id}/`)).toBe(true);
    expect(ado.identity).toMatchObject({ kind: 'person' });
    expect(JSON.stringify(sources)).not.toContain(ADO_TOKEN);
  });

  it('adds a GitHub Enterprise Server source and lists its organisations and repositories, well inside 30 seconds', async () => {
    const url = await start();
    const api = client();
    const began = Date.now();
    const added = await api.addSource({ platform: 'github', edition: 'ghes', url });
    const { sources } = await api.sources();
    expect(Date.now() - began).toBeLessThan(30_000);

    expect(sources).toHaveLength(1);
    expect(sources[0]).toEqual(added);
    expect(added).toMatchObject({ platform: 'github', edition: 'ghes', access: 'ok', identity: { login: 'priya-raman', kind: 'person' } });
    expect(added.id).toMatch(/^gh:127\.0\.0\.1:\d+$/);
    expect(names(added, 'org')).toContain('contoso');
    expect(names(added, 'repo')).toEqual(expect.arrayContaining(['web-app']));
    const repo = added.nodes.find((n) => n.name === 'web-app');
    expect(repo?.parent).toBe(`${added.id}/contoso`);
    expect(repo?.key).toBe(`${added.id}/contoso/web-app`);
  });

  it('says on every node whether sync leaves it alone, and excludes and includes one at a time @AC-F01-4.1', async () => {
    const url = await start();
    const api = client();
    const added = await api.addSource({ platform: 'github', edition: 'ghes', url });
    expect(added.nodes.every((n) => n.exclusion.excluded === false && n.exclusion.own === false && n.exclusion.by === undefined)).toBe(true);

    const org = added.nodes.find((n) => n.level === 'org' && n.name === 'contoso');
    const repo = added.nodes.find((n) => n.name === 'web-app');
    const other = added.nodes.find((n) => n.name === 'billing-api');
    const out = await api.setExclusion({ id: added.id, key: org?.key as string, excluded: true });
    const byKey = (s: SourceView, key: string) => s.nodes.find((n) => n.key === key)?.exclusion;
    expect(byKey(out, org?.key as string)).toEqual({ excluded: true, own: true });
    expect(byKey(out, repo?.key as string)).toEqual({ excluded: true, own: false, by: { key: org?.key, name: 'contoso', level: 'org' } });

    const back = await api.setExclusion({ id: added.id, key: repo?.key as string, excluded: false });
    expect(byKey(back, repo?.key as string)).toEqual({ excluded: false, own: true });
    expect(byKey(back, other?.key as string)?.excluded).toBe(true);
    // The list a later read gets says the same, and the sync setting holds it.
    expect(byKey((await api.sources()).sources[0] as SourceView, repo?.key as string)).toEqual({ excluded: false, own: true });
    expect((await settings.resolver.get<boolean>(SYNC_KEYS.excluded, { level: 'org', key: org?.key as string }, { id: OWNER as never, kind: 'local' })).value).toBe(true);

    const cleared = await api.setExclusion({ id: added.id, key: org?.key as string, excluded: false });
    expect(byKey(cleared, org?.key as string)).toEqual({ excluded: false, own: false });
  });

  it('refuses to exclude something that is not under the source, and a body the schema does not allow', async () => {
    const url = await start();
    const api = client();
    const added = await api.addSource({ platform: 'github', edition: 'ghes', url });
    await expect(api.setExclusion({ id: added.id, key: 'gh:elsewhere/org/repo', excluded: true })).rejects.toMatchObject({ status: 404 });
    await expect(api.setExclusion({ id: 'gh:nope', key: added.nodes[0]?.key as string, excluded: true })).rejects.toMatchObject({ status: 404 });
    await expect(api.setExclusion({ id: added.id, key: added.nodes[0]?.key as string, excluded: 'yes' } as never)).rejects.toMatchObject({ status: 400 });
  });

  it('refuses the same host twice, a body the schema does not allow, and a source with no credential', async () => {
    const url = await start();
    const api = client();
    await api.addSource({ platform: 'github', edition: 'ghes', url });
    await expect(api.addSource({ platform: 'github', edition: 'ghes', url })).rejects.toMatchObject({ status: 409, code: 'already-added' });
    await expect(api.addSource({ platform: 'gitlab', edition: 'ghes', url } as never)).rejects.toMatchObject({ status: 400, code: 'bad-request' });
    await expect(api.addSource({ platform: 'github', edition: 'ghes', url, token: 'nope' } as never)).rejects.toMatchObject({ status: 400, code: 'bad-request' }); // a token cannot be sent here at all
    hasCredential = false;
    await api.removeSource({ id: (await api.sources()).sources[0]?.id ?? '' });
    await expect(api.addSource({ platform: 'github', edition: 'ghes', url })).rejects.toMatchObject({ status: 409, code: 'no-credential' });
    expect((await api.sources()).sources).toEqual([]);
  });

  it('says why an address is refused, without storing anything', async () => {
    await start();
    const api = client();
    await expect(api.addSource({ platform: 'github', edition: 'ghes', url: 'http://ghe.contoso.test' })).rejects.toMatchObject({ status: 400, code: 'bad-url', message: expect.stringContaining('https') });
    await expect(api.addSource({ platform: 'github', edition: 'ado-services' as never, url: 'https://x.test' })).rejects.toMatchObject({ status: 400, code: 'unknown-edition' });
    expect((await api.sources()).sources).toEqual([]);
  });

  it('rediscovers: a repository renamed since shows under its new name and the old one is gone', async () => {
    const url = await start();
    const api = client();
    const added = await api.addSource({ platform: 'github', edition: 'ghes', url });
    expect(names(added, 'repo')).toContain('jobs');
    expect(names(added, 'repo')).not.toContain('late-repo');
    now += 3_600_000;
    mock.loadScenario(scenario((s) => {
      // The mock numbers repos by position, so the last one under a new name is the same repository renamed: its row keeps its identity.
      s.repos.push({ ...s.repos.pop(), name: 'late-repo' });
    }));
    const again = await api.rediscoverSource({ id: added.id });
    expect(names(again, 'repo')).toContain('late-repo');
    expect(names(again, 'repo')).not.toContain('jobs');
    expect(again.lastDiscoveredAt).toBe(now);
    expect((await api.sources()).sources[0]).toEqual(again);
  });

  it('answers 409 key-clash, with the reason, when two repositories swap names, and keeps the tree', async () => {
    const url = await start();
    const api = client();
    const added = await api.addSource({ platform: 'github', edition: 'ghes', url });
    now += 3_600_000;
    mock.loadScenario(scenario((s) => {
      // The mock numbers repos by position: swapping the names of the first two swaps what each key means.
      const [a, b] = [s.repos[0], s.repos[1]];
      s.repos[0] = { ...a, name: b.name };
      s.repos[1] = { ...b, name: a.name };
    }));
    await expect(api.rediscoverSource({ id: added.id })).rejects.toMatchObject({ status: 409, code: 'key-clash', message: expect.stringContaining('Nothing was changed') });
    expect((await api.sources()).sources[0]).toEqual(added);
  });

  it('removes a source and everything under it, and says not-found the second time', async () => {
    const url = await start();
    const api = client();
    const { id } = await api.addSource({ platform: 'github', edition: 'ghes', url });
    expect(await api.removeSource({ id })).toEqual({ removed: true });
    expect((await api.sources()).sources).toEqual([]);
    expect((db.prepare('SELECT count(*) AS n FROM scope_node').get() as { n: number }).n).toBe(0);
    await expect(api.removeSource({ id })).rejects.toBeInstanceOf(ApiError);
    await expect(api.rediscoverSource({ id })).rejects.toMatchObject({ status: 404, code: 'not-found' });
  });

  it('never carries the token, in a reply or in the database', async () => {
    const url = await start();
    const api = client();
    const added = await api.addSource({ platform: 'github', edition: 'ghes', url });
    const everything = JSON.stringify([added, await api.sources()]);
    expect(everything).not.toContain(TOKEN);
    for (const t of (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name)) {
      expect(JSON.stringify(db.prepare(`SELECT * FROM ${t}`).all())).not.toContain(TOKEN);
    }
  });

  it('answers 401 to every Sources route without the launch token', async () => {
    await start();
    for (const [method, url] of [['GET', '/api/v1/sources'], ['POST', '/api/v1/sources'], ['POST', '/api/v1/sources/rediscover'], ['POST', '/api/v1/sources/remove']] as const) {
      expect((await app.inject({ method, url })).statusCode).toBe(401);
    }
  });
});
