import type { ConnectorReads, IdentityDto, ScopeNodeDto, SourceConnector, SourceRef, TokenSource } from '@prdash/contracts';
import { SOURCE_CONNECTOR_CONTRACT_VERSION } from '@prdash/contracts';
import { Secret } from '@prdash/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConnectorFailure } from '../../connectors/index.js';
import { REPOSITORIES, createSqliteSourceIdentityStore, createSqliteSourceStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db } from '../../storage/index.js';
import { createSourcesService, SourceError, type SourcesService } from '../app/sources.js';
import type { SourcePlatform } from '../domain/platforms.js';
import { sourceAccessOf, toNodeRows } from '../domain/scope-nodes.js';

// F01 T013: the sources service. A stub platform and connector stand in for the real ones (the mocks are exercised in
// server/test/sources-api.test.ts), so what is under test is the service: what it validates, stores, keeps and refuses.

const CANARY = 'mock-token-canary-do-not-use-0000';
const OWNER = 'owner-1';
let clock = Date.UTC(2026, 11, 16, 10, 0, 0);

const platform: SourcePlatform = {
  platform: 'github',
  editions: ['cloud', 'server'],
  topLevel: 'project',
  normaliseUrl: (_edition, typed) => {
    if (!/^https:\/\//.test(typed)) throw new Error('Use an https:// URL.');
    return typed.replace(/\/+$/, '');
  },
  sourceId: (_edition, baseUrl) => `stub:${new URL(baseUrl).host}`,
  displayName: (_edition, baseUrl) => new URL(baseUrl).host,
};

const ME: IdentityDto = { platformUserId: 'u-1', login: 'priya', kind: 'person', email: 'priya@contoso.test', emailVerified: true, displayName: 'Priya', groupsReadable: false };

interface Script {
  identity: () => Promise<IdentityDto>;
  nodes: () => ScopeNodeDto[] | Error;
  tokensSeen: TokenSource[];
}

const tree = (host: string, extra: ScopeNodeDto[] = []): ScopeNodeDto[] => [
  { level: 'org', platformId: 'P1', naturalKey: `stub:${host}/Payments`, name: 'Payments' },
  { level: 'repo', platformId: 'R1', naturalKey: `stub:${host}/Payments/ledger`, name: 'ledger', parent: 'P1' },
  { level: 'repo', platformId: 'R2', naturalKey: `stub:${host}/Payments/api`, name: 'api', parent: 'P1' },
  ...extra,
];

let db: Db;
let script: Script;
let credentialFor: (src: SourceRef, ref?: string) => TokenSource | undefined;
let service: SourcesService;

const connector = (): SourceConnector => ({
  id: 'stub', contract: 'source-connector', contractVersion: SOURCE_CONNECTOR_CONTRACT_VERSION, platform: 'github',
  capabilities: { voteKinds: [], rerunChecks: 'none', autoMerge: false, iterations: false, ownershipSource: 'none' },
  create: (_src, tokens) => {
    script.tokensSeen.push(tokens);
    const reads = {
      getIdentity: () => script.identity(),
      async *discover() {
        const out = script.nodes();
        if (out instanceof Error) throw out;
        for (const n of out) yield n;
      },
    } as unknown as ConnectorReads;
    return { reads, writes: {} as never };
  },
});

const ADD = { platform: 'github', edition: 'cloud', url: 'https://tfs.contoso.test/' };

beforeEach(() => {
  clock = Date.UTC(2026, 11, 16, 10, 0, 0);
  db = openMemoryStorage();
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: () => clock, ulid: () => 'ULID' as never, localDay: () => '2026-12-16' });
  script = { identity: () => Promise.resolve(ME), nodes: () => tree('tfs.contoso.test'), tokensSeen: [] };
  credentialFor = () => ({ getToken: () => Promise.resolve(new Secret(CANARY)) });
  service = createSourcesService({
    stores: { sources: createSqliteSourceStore({ db }), identities: createSqliteSourceIdentityStore({ db }) },
    unitOfWork: registry.forSection('sync'),
    connectors: { list: () => [connector()] },
    platforms: [platform],
    credentials: { tokenSource: (src, ref) => credentialFor(src, ref) },
    ownerId: OWNER,
    now: () => clock,
  });
});
afterEach(() => db.close());

const count = (table: string): number => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;

describe('adding a source', () => {
  it('validates with one identity read and one discovery, then stores the source, its tree and the credential identity', async () => {
    const added = await service.add(ADD);
    expect(added.source).toMatchObject({ id: 'stub:tfs.contoso.test', ownerId: OWNER, baseUrl: 'https://tfs.contoso.test', edition: 'cloud', displayName: 'tfs.contoso.test', access: 'ok', addedAt: clock, lastDiscoveredAt: clock });
    expect(added.nodes.map((n) => [n.naturalKey, n.level, n.parent])).toEqual([
      ['stub:tfs.contoso.test/Payments', 'project', null],
      ['stub:tfs.contoso.test/Payments/api', 'repo', 'stub:tfs.contoso.test/Payments'],
      ['stub:tfs.contoso.test/Payments/ledger', 'repo', 'stub:tfs.contoso.test/Payments'],
    ]);
    expect(added.identity).toMatchObject({ login: 'priya', platformUserId: 'u-1', email: 'priya@contoso.test', emailVerified: true, kind: 'person', groupsReadable: false });
    expect(await service.list()).toHaveLength(1);
  });

  it('keeps the access state of every node, and a source nobody can read is marked', async () => {
    script.nodes = () => [
      { level: 'org', platformId: 'O1', naturalKey: 'stub:tfs.contoso.test/a', name: 'a', access: 'sso-required' },
      { level: 'org', platformId: 'O2', naturalKey: 'stub:tfs.contoso.test/b', name: 'b', access: 'no-access' },
    ];
    const added = await service.add(ADD);
    expect(added.nodes.map((n) => [n.name, n.access])).toEqual([['a', 'sso-required'], ['b', 'no-access']]);
    expect(added.source.access).toBe('no-access');
    expect(sourceAccessOf(toNodeRows('s', [{ level: 'org', platformId: 'x', naturalKey: 'k', name: 'k', access: 'sso-required' }], 1, 'org'))).toBe('sso-required');
    expect(sourceAccessOf([{ access: 'ok' }, { access: 'no-access' }])).toBe('ok');
  });

  it('hands the connector a token source and passes the chosen credential reference to the credentials, not to the connector', async () => {
    const asked: (string | undefined)[] = [];
    credentialFor = (_src, ref) => { asked.push(ref); return { getToken: () => Promise.resolve(new Secret(CANARY)) }; };
    await service.add({ ...ADD, credentialRef: 'cred-work' });
    expect(asked).toEqual(['cred-work']);
    expect(script.tokensSeen).toHaveLength(1);
  });

  it('stores nothing when the credential is refused, and says what to do', async () => {
    script.identity = () => Promise.reject(new ConnectorFailure('unauthorized', 'The platform did not accept this credential.'));
    await expect(service.add(ADD)).rejects.toMatchObject({ code: 'credential-rejected', message: expect.stringContaining('did not accept') });
    expect([count('source'), count('scope_node'), count('source_identity')]).toEqual([0, 0, 0]);
  });

  it('stores nothing when discovery fails after the identity was read', async () => {
    script.nodes = () => new ConnectorFailure('unreachable', 'The host could not be reached.');
    await expect(service.add(ADD)).rejects.toMatchObject({ code: 'unreachable' });
    expect([count('source'), count('scope_node'), count('source_identity')]).toEqual([0, 0, 0]);
  });

  it('carries a rate limit time through, and does not translate a bug into a user message', async () => {
    script.nodes = () => new ConnectorFailure('rate-limited', 'Slow down.', { retryAt: clock + 60_000 });
    await expect(service.add(ADD)).rejects.toMatchObject({ code: 'rate-limited', retryAt: clock + 60_000 });
    script.nodes = () => new TypeError('boom');
    await expect(service.add(ADD)).rejects.toBeInstanceOf(TypeError);
  });

  it('refuses a credential that sees nothing, with nothing stored', async () => {
    script.nodes = () => [];
    await expect(service.add(ADD)).rejects.toMatchObject({ code: 'nothing-found' });
    expect(count('source')).toBe(0);
  });

  it('refuses without a credential, without a connector, an unknown platform or edition, and a bad address', async () => {
    credentialFor = () => undefined;
    await expect(service.add(ADD)).rejects.toMatchObject({ code: 'no-credential' });
    await expect(service.add({ ...ADD, platform: 'nope' })).rejects.toMatchObject({ code: 'unknown-platform' });
    await expect(service.add({ ...ADD, edition: 'moon' })).rejects.toMatchObject({ code: 'unknown-edition' });
    await expect(service.add({ ...ADD, url: 'http://insecure.test' })).rejects.toMatchObject({ code: 'bad-url', message: 'Use an https:// URL.' });
    const bare = createSourcesService({
      stores: { sources: createSqliteSourceStore({ db }), identities: createSqliteSourceIdentityStore({ db }) },
      unitOfWork: createUnitOfWork(db).unitOfWork(), connectors: { list: () => [] }, platforms: [platform], credentials: { tokenSource: () => undefined }, ownerId: OWNER, now: () => clock,
    });
    await expect(bare.add(ADD)).rejects.toMatchObject({ code: 'no-connector' });
    expect(count('source')).toBe(0);
  });

  it('adds one host once, even when two adds race', async () => {
    const results = await Promise.allSettled([service.add(ADD), service.add(ADD)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ code: 'already-added' });
    await expect(service.add(ADD)).rejects.toMatchObject({ code: 'already-added' });
  });

  it('puts no token anywhere in the database', async () => {
    await service.add(ADD);
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
    for (const t of tables) expect(JSON.stringify(db.prepare(`SELECT * FROM ${t}`).all())).not.toContain(CANARY);
  });
});

describe('rediscovering a source', () => {
  beforeEach(async () => {
    await service.add(ADD);
    clock += 3_600_000;
  });

  it('adds new nodes, keeps a renamed one under its identity, and drops the ones that vanished', async () => {
    script.nodes = () => [
      { level: 'org', platformId: 'P1', naturalKey: 'stub:tfs.contoso.test/Billing', name: 'Billing' }, // the project was renamed
      { level: 'repo', platformId: 'R1', naturalKey: 'stub:tfs.contoso.test/Billing/ledger', name: 'ledger', parent: 'P1' },
      { level: 'repo', platformId: 'R9', naturalKey: 'stub:tfs.contoso.test/Billing/new-repo', name: 'new-repo', parent: 'P1' },
    ];
    const next = await service.rediscover('stub:tfs.contoso.test');
    expect(next.nodes.map((n) => [n.naturalKey, n.platformId])).toEqual([
      ['stub:tfs.contoso.test/Billing', 'P1'],
      ['stub:tfs.contoso.test/Billing/ledger', 'R1'],
      ['stub:tfs.contoso.test/Billing/new-repo', 'R9'],
    ]); // R2 (api) is gone; P1 and R1 are the same rows under new keys
    expect(next.nodes.every((n) => n.parent === null || n.parent === 'stub:tfs.contoso.test/Billing')).toBe(true);
    expect(next.source.lastDiscoveredAt).toBe(clock);
  });

  it('refuses with a key-clash, and keeps the stored tree, when a rename lands on a key another node holds (two repositories swap names)', async () => {
    const before = (await service.get('stub:tfs.contoso.test'))?.nodes;
    script.nodes = () => [
      { level: 'org', platformId: 'P1', naturalKey: 'stub:tfs.contoso.test/Payments', name: 'Payments' },
      { level: 'repo', platformId: 'R1', naturalKey: 'stub:tfs.contoso.test/Payments/api', name: 'api', parent: 'P1' },
      { level: 'repo', platformId: 'R2', naturalKey: 'stub:tfs.contoso.test/Payments/ledger', name: 'ledger', parent: 'P1' },
    ];
    const failure = await service.rediscover('stub:tfs.contoso.test').then(() => undefined, (e: unknown) => e);
    expect(failure).toBeInstanceOf(SourceError);
    expect(failure).toMatchObject({ code: 'key-clash' });
    expect((failure as SourceError).message).toMatch(/"ledger".*"api"|"api".*"ledger"/); // names both, so the reason can be read
    expect((await service.get('stub:tfs.contoso.test'))?.nodes).toEqual(before);
    script.nodes = () => tree('tfs.contoso.test');
    expect((await service.rediscover('stub:tfs.contoso.test')).nodes).toHaveLength(3); // and the next pass, with the names settled, goes through
  });

  it('is not a clash when a repository is deleted and another is created under its old name', async () => {
    script.nodes = () => [
      { level: 'org', platformId: 'P1', naturalKey: 'stub:tfs.contoso.test/Payments', name: 'Payments' },
      { level: 'repo', platformId: 'R7', naturalKey: 'stub:tfs.contoso.test/Payments/api', name: 'api', parent: 'P1' },
    ];
    expect((await service.rediscover('stub:tfs.contoso.test')).nodes.map((n) => n.platformId)).toEqual(['P1', 'R7']);
  });

  it('does not drop a node when two reads land in the same millisecond', async () => {
    script.nodes = () => tree('tfs.contoso.test').slice(0, 2);
    const first = await service.rediscover('stub:tfs.contoso.test');
    expect(first.nodes).toHaveLength(2);
    script.nodes = () => tree('tfs.contoso.test').slice(0, 1);
    expect((await service.rediscover('stub:tfs.contoso.test')).nodes).toHaveLength(1); // same `now`, still exact
  });

  it('refreshes who the credential is', async () => {
    script.identity = () => Promise.resolve({ ...ME, groupsReadable: true });
    expect((await service.rediscover('stub:tfs.contoso.test')).identity?.groupsReadable).toBe(true);
  });

  it('keeps what was stored when the host fails, and records why', async () => {
    script.nodes = () => new ConnectorFailure('unreachable', 'The host could not be reached.');
    await expect(service.rediscover('stub:tfs.contoso.test')).rejects.toMatchObject({ code: 'unreachable' });
    const kept = await service.get('stub:tfs.contoso.test');
    expect(kept?.nodes).toHaveLength(3);
    expect(kept?.source.access).toBe('unreachable');
    script.nodes = () => tree('tfs.contoso.test');
    expect((await service.rediscover('stub:tfs.contoso.test')).source.access).toBe('ok'); // and recovers
  });

  it('marks a refused credential, and leaves a rate limit out of the access state', async () => {
    script.identity = () => Promise.reject(new ConnectorFailure('unauthorized', 'No.'));
    await expect(service.rediscover('stub:tfs.contoso.test')).rejects.toMatchObject({ code: 'credential-rejected' });
    expect((await service.get('stub:tfs.contoso.test'))?.source.access).toBe('no-access');
    script.identity = () => Promise.reject(new ConnectorFailure('rate-limited', 'Later.', { retryAt: clock + 1 }));
    await service.rediscover('stub:tfs.contoso.test').catch(() => undefined);
    expect((await service.get('stub:tfs.contoso.test'))?.source.access).toBe('no-access'); // unchanged: a limit says nothing about access
  });

  it('keeps the tree when the credential suddenly sees nothing, rather than forgetting it', async () => {
    script.nodes = () => [];
    await expect(service.rediscover('stub:tfs.contoso.test')).rejects.toMatchObject({ code: 'no-access' });
    expect((await service.get('stub:tfs.contoso.test'))?.nodes).toHaveLength(3);
  });

  it('joins a second rediscovery that starts while one is running', async () => {
    let reads = 0;
    script.nodes = () => { reads++; return tree('tfs.contoso.test'); };
    await Promise.all([service.rediscover('stub:tfs.contoso.test'), service.rediscover('stub:tfs.contoso.test')]);
    expect(reads).toBe(1);
  });

  it('says not-found for a source that is not connected, and for another owner\'s', async () => {
    await expect(service.rediscover('stub:nowhere.test')).rejects.toBeInstanceOf(SourceError);
    const other = createSourcesService({
      stores: { sources: createSqliteSourceStore({ db }), identities: createSqliteSourceIdentityStore({ db }) },
      unitOfWork: createUnitOfWork(db).unitOfWork(), connectors: { list: () => [connector()] }, platforms: [platform], credentials: { tokenSource: credentialFor }, ownerId: 'someone-else', now: () => clock,
    });
    await expect(other.rediscover('stub:tfs.contoso.test')).rejects.toMatchObject({ code: 'not-found' });
    expect(await other.list()).toEqual([]);
    expect(await other.get('stub:tfs.contoso.test')).toBeUndefined();
  });
});

describe('removing a source', () => {
  it('takes the source, its tree and its identity with it', async () => {
    await service.add(ADD);
    await service.remove('stub:tfs.contoso.test');
    expect([count('source'), count('scope_node'), count('source_identity')]).toEqual([0, 0, 0]);
    expect(await service.list()).toEqual([]);
    await expect(service.remove('stub:tfs.contoso.test')).rejects.toMatchObject({ code: 'not-found' });
  });
});

it('registers its repositories with the unit of work under the names the storage section uses', () => {
  expect(Object.values(REPOSITORIES)).toEqual(expect.arrayContaining(['sources', 'source-identities']));
});
