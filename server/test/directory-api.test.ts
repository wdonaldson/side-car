/* eslint-disable @typescript-eslint/no-explicit-any */
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import type { DirectoryResponse } from '@prdash/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createAdoConnector, createGithubConnector } from '../src/sections/connectors/index.js';
import { createIdentityBuilder, createLinkingService, directoryView } from '../src/sections/directory/index.js';
import { createSqliteDirectoryStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db } from '../src/sections/storage/index.js';
import { adoPlatform, createIdentityReader, createSourcesService, githubPlatform } from '../src/sections/sync/index.js';

// F01 T028 (AC-F01-6.2) over the wire: two accounts with one email, one on each mock platform, are one person; two that do not
// share a verified email can be linked and unlinked by the user; an unlink is remembered across the next pass.

const OWNER = 'owner-1';
const T0 = Date.UTC(2026, 2, 2, 10);
const COOKIE = 'prdash_token_80=launch-token-0123456789';

let github: MockGithub;
let ado: MockAdo;
let db: Db;
let app: FastifyInstance;
let refresh: () => Promise<unknown>;
let autoLink: () => Promise<number>;

async function boot(adoToken = 'mock-ado-pat-priya', tweak: (s: any) => void = () => undefined): Promise<void> {
  const scenario = JSON.parse(JSON.stringify(loadScenario('default'))) as any;
  // Priya is the same person on both: her GitHub token may read her verified address, and her Azure DevOps sign-in name is that address.
  scenario.tokens[0].scopes = ['repo', 'read:org', 'user:email'];
  scenario.users[0].email = 'priya.raman@contoso.example';
  tweak(scenario);
  github = await createMockGithub({ scenario, logDestination: memoryDestination() });
  const ghUrl = await github.listen(0);
  ado = await createMockAdo({ scenario, flavor: 'services', logDestination: memoryDestination() });
  const adoUrl = await ado.listen(0);
  db = openMemoryStorage();
  let n = 0;
  const ulid = (): never => `ULID${String(++n).padStart(8, '0')}` as never;
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: () => T0, ulid, localDay: () => '2026-03-02' });
  const logs = createLoggerFactory({ destination: memoryDestination(), level: 'debug' });
  const connectors = { list: () => [createGithubConnector({ logs }), createAdoConnector({ logs })] };
  const credentials = { tokenSource: (src: { sourceId: string }) => ({ getToken: () => Promise.resolve(new Secret(src.sourceId.startsWith('ado:') ? adoToken : 'mock-token-priya')) }) };
  const sources = createSqliteSourceStore({ db });
  const identities = createSqliteSourceIdentityStore({ db });
  const service = createSourcesService({ stores: { sources, identities }, unitOfWork: registry.forSection('sync'), connectors, platforms: [githubPlatform, adoPlatform], credentials, ownerId: OWNER, now: () => T0 });
  await service.add({ platform: 'github', edition: 'ghes', url: ghUrl });
  await service.add({ platform: 'ado', edition: 'ado-services', url: `${adoUrl}/contoso` });
  const store = createSqliteDirectoryStore(db);
  const reader = createIdentityReader({ stores: { sources, identities } });
  const builder = createIdentityBuilder({ store, reader, ownerId: OWNER, ulid });
  const linking = createLinkingService({ store, ownerId: OWNER, ulid, now: () => T0 });
  refresh = () => builder.refresh();
  autoLink = () => linking.autoLink();
  app = await buildApp({
    token: 'launch-token-0123456789',
    webRoot: '/nonexistent-web-root',
    directory: {
      service: linking,
      sources: async () => {
        const seen = await reader.read(OWNER);
        return (await sources.list(OWNER)).map((s) => ({ id: s.id, name: s.displayName, platform: s.platform, groupsReadable: seen.find((i) => i.source.id === s.id)?.identity.groupsReadable ?? null }));
      },
    },
  });
}

afterEach(async () => {
  await app.close();
  await github.close();
  await ado.close();
  db.close();
});

const get = async (): Promise<DirectoryResponse> => (await app.inject({ method: 'GET', url: '/api/v1/directory', headers: { cookie: COOKIE } })).json();
const post = async (url: string, payload: unknown): Promise<{ status: number; body: any }> => {
  const res = await app.inject({ method: 'POST', url, headers: { cookie: COOKIE }, payload: payload as never });
  return { status: res.statusCode, body: res.json() };
};

describe('one person across GitHub and Azure DevOps', () => {
  beforeEach(async () => {
    await boot();
    await refresh();
  });

  it('shows two accounts with one verified email as one person, and nothing to ask @AC-F01-6.2', async () => {
    const before = await get();
    expect(before.accounts).toHaveLength(2);
    expect(before.accounts.every((a) => a.isMe && a.personId === null)).toBe(true);
    expect(before.accounts.map((a) => a.email)).toEqual(['priya.raman@contoso.example', 'priya.raman@contoso.example']);
    await autoLink();
    const after = await get();
    expect(after.people).toHaveLength(1);
    expect(after.people[0]?.accounts).toHaveLength(2);
    expect(after.accounts.map((a) => a.personId)).toEqual([after.people[0]?.id, after.people[0]?.id]);
    expect(new Set(after.accounts.map((a) => a.sourceName)).size).toBe(2);
    expect(after.accounts.every((a) => a.sourceName !== a.sourceId)).toBe(true);
    expect(after.suggestions).toEqual([]);
  });

  it('lets me unlink them, remembers it across the next pass, and lets me link them again @AC-F01-6.2', async () => {
    await autoLink();
    const [account] = (await get()).accounts;
    const unlinked = await post('/api/v1/directory/unlink', { sourceId: account?.sourceId, platformUserId: account?.platformUserId });
    expect(unlinked.status).toBe(200);
    expect(unlinked.body.people).toEqual([]);
    await refresh();
    expect(await autoLink()).toBe(0);
    expect((await get()).people).toEqual([]);

    const [a, b] = (await get()).accounts;
    const linked = await post('/api/v1/directory/link', { a: { sourceId: a?.sourceId, platformUserId: a?.platformUserId }, b: { sourceId: b?.sourceId, platformUserId: b?.platformUserId } });
    expect(linked.status).toBe(200);
    expect(linked.body.people).toHaveLength(1);
  });

  it('says why a link is refused @AC-F01-6.2', async () => {
    await autoLink();
    const [a] = (await get()).accounts;
    const key = { sourceId: a?.sourceId, platformUserId: a?.platformUserId };
    expect((await post('/api/v1/directory/link', { a: key, b: key })).status).toBe(400);
    expect((await post('/api/v1/directory/link', { a: key, b: { sourceId: 'gh:nowhere', platformUserId: 'x' } })).status).toBe(404);
    expect((await post('/api/v1/directory/unlink', { sourceId: 'gh:nowhere', platformUserId: 'x' })).status).toBe(404);
    expect((await post('/api/v1/directory/link', { a: key })).status).toBe(400);
  });
});

describe('two accounts that do not share a verified email', () => {
  beforeEach(async () => {
    // Tomas signs in to Azure DevOps and Priya to GitHub; the Azure DevOps profile carries Priya's name, which means nothing.
    await boot('mock-ado-pat-tomas', (s) => {
      s.ado.identities.find((i: { key: string }) => i.key === 'tomas-berg').displayName = 'Priya Raman';
    });
    await refresh();
  });

  it('stay apart, whatever their display names, and nothing suggests a link @AC-F01-6.2', async () => {
    expect(await autoLink()).toBe(0);
    const view = await get();
    expect(view.accounts.map((a) => a.displayName)).toEqual(['Priya Raman', 'Priya Raman']);
    expect(view.people).toEqual([]);
    expect(view.suggestions).toEqual([]);
  });

  it('are linked when I say so, and the link is mine, not a guess @AC-F01-6.2', async () => {
    const [a, b] = (await get()).accounts;
    const result = await post('/api/v1/directory/link', { a: { sourceId: a?.sourceId, platformUserId: a?.platformUserId }, b: { sourceId: b?.sourceId, platformUserId: b?.platformUserId } });
    expect(result.status).toBe(200);
    expect(result.body.people).toHaveLength(1);
    expect(await createSqliteDirectoryStore(db).links(OWNER)).toMatchObject([{ linkKind: 'user' }, { linkKind: 'user' }]);
  });
});

describe('a credential that cannot read groups', () => {
  it('says which features degrade and how, per source, and nothing for a source that can @AC-F01-6.3', async () => {
    // Priya's GitHub token has no read:org scope; her Azure DevOps token can read the Graph.
    await boot('mock-ado-pat-priya', (s) => { s.tokens[0].scopes = ['repo', 'user:email']; });
    await refresh();
    const view = await get();
    const gh = view.sources.find((s) => s.id.startsWith('gh'));
    const adoSource = view.sources.find((s) => s.id.startsWith('ado'));
    expect(view.sources).toHaveLength(2);
    expect(gh?.groupsReadable).toBe(false);
    expect(gh?.degraded.map((d) => d.feature)).toEqual(['team-review-requests', 'codeowners-teams', 'load-by-team']);
    expect(gh?.degraded[0]?.fix).toMatch(/read:org/);
    expect(adoSource?.degraded).toEqual([]);
  });

  it('claims nothing when the platform did not say @AC-F01-6.3', () => {
    // A fine-grained token, or an edition without a Graph, leaves the question open: the source is listed, with no claim.
    const view = directoryView({ accounts: [], people: [], suggestions: [] }, [{ id: 'gh:1', name: 'GitHub', platform: 'github', groupsReadable: null }]);
    expect(view.sources).toEqual([{ id: 'gh:1', name: 'GitHub', degraded: [] }]);
  });
});
