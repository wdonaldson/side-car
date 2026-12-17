import { createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createCredentialsService, createFakeKeychain, createMemoryCredentialStore, createRunTool, createSourceCredentials, type CredentialsService } from '../src/sections/credentials/index.js';
import { createAdoConnector, createGithubConnector } from '../src/sections/connectors/index.js';
import {
  createSqliteSourceIdentityStore, createSqliteSourceStore, createSqliteSyncStateStore, createSqlitePullRequestStore, createSqliteInvolvementStore, createUnitOfWork, openMemoryStorage,
  registerStorageRepositories, type Db,
} from '../src/sections/storage/index.js';
import { adoPlatform, createCycle, createPrCache, createSourcesService, githubPlatform, type SourcesService } from '../src/sections/sync/index.js';

// F12 T013 (AC-F12-1.1): a credential set up in `credentials` reaches a running sync. Each method (a token file, a keychain item,
// a signed-in `gh`) makes the real connector's authenticated calls to the mock GitHub, a token file does the same on the mock
// Azure DevOps, and a credential that stops being readable makes the cycle wait for one. Tokens are the mocks' own fakes.

const GH_TOKEN = 'mock-token-priya';
const ADO_TOKEN = 'mock-ado-pat-tomas';
const T0 = Date.UTC(2026, 2, 2, 10);

let dir = '';
let github: MockGithub;
let ado: MockAdo;
let db: Db;
let ghUrl = '';
let adoUrl = '';
let service: CredentialsService;
let sources: SourcesService;
let makeCycle: () => ReturnType<typeof createCycle>;
let counter = 0;

const write = (name: string, token: string): string => {
  const path = join(dir, name);
  writeFileSync(path, `${token}\n`);
  return path;
};

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'prdash-cred-methods-'));
  const gh = join(dir, 'gh');
  writeFileSync(gh, `#!/usr/bin/env node\nprocess.stdout.write('${GH_TOKEN}\\n');\n`);
  chmodSync(gh, 0o755);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

beforeEach(async () => {
  counter = 0;
  const scenario = JSON.parse(JSON.stringify(loadScenario('default'))) as never;
  github = await createMockGithub({ scenario, logDestination: memoryDestination() });
  ghUrl = await github.listen(0);
  ado = await createMockAdo({ scenario, flavor: 'services', logDestination: memoryDestination() });
  adoUrl = `${await ado.listen(0)}/contoso`;
  db = openMemoryStorage();
  const ulid = (): never => `ULID${String(++counter).padStart(8, '0')}` as never;
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: () => T0, ulid, localDay: () => '2026-03-02' });
  const logs = createLoggerFactory({ destination: memoryDestination(), level: 'debug' });
  service = createCredentialsService({
    store: createMemoryCredentialStore(), ownerId: 'owner-1', now: () => T0, ulid,
    keychain: createFakeKeychain([{ item: { service: 'contoso-github' }, value: GH_TOKEN }]),
    run: createRunTool({ env: { PATH: process.env['PATH'] ?? '' }, toolPaths: { gh: join(dir, 'gh') } }),
    askpassPath: () => Promise.resolve('/unused'),
  });
  const credentials = createSourceCredentials(service);
  const connectors = { list: () => [createGithubConnector({ logs }), createAdoConnector({ logs })] };
  const sourceStore = createSqliteSourceStore({ db });
  const identities = createSqliteSourceIdentityStore({ db });
  sources = createSourcesService({ stores: { sources: sourceStore, identities }, unitOfWork: registry.forSection('sync'), connectors, platforms: [githubPlatform, adoPlatform], credentials, ownerId: 'owner-1', now: () => T0 });
  const cache = createPrCache({ unitOfWork: registry.unitOfWork(), stores: { pullRequests: createSqlitePullRequestStore({ db, now: () => T0 }), involvement: createSqliteInvolvementStore({ db }) }, now: () => T0 });
  makeCycle = () => createCycle({
    stores: { sources: sourceStore, identities, state: createSqliteSyncStateStore({ db }) }, unitOfWork: registry.unitOfWork(), cache, connectors, credentials,
    excluded: () => Promise.resolve(false), reservePercent: () => Promise.resolve(10), now: () => T0, ulid,
  });
});
afterEach(async () => {
  await github.close();
  await ado.close();
  db.close();
});

const ghSourceId = (): string => githubPlatform.sourceId('ghes', githubPlatform.normaliseUrl('ghes', ghUrl));
const adoSourceId = (): string => adoPlatform.sourceId('ado-services', adoPlatform.normaliseUrl('ado-services', adoUrl));
const poll = (cycle: ReturnType<typeof createCycle>, id: string) => cycle.run(id, { trigger: 'scheduled', signal: new AbortController().signal });

describe('each method reaches a running sync', () => {
  it('a token file: adds the source through the mock GitHub, then a poll reads its PRs', async () => {
    await service.create({ name: 'Contoso token file', scopeRef: ghSourceId(), purpose: 'api', kind: 'file', locator: write('gh.token', GH_TOKEN) });
    const added = await sources.add({ platform: 'github', edition: 'ghes', url: ghUrl });
    expect(added.identity?.login).toBeTruthy();
    expect(await poll(makeCycle(), added.source.id)).toMatchObject({ state: 'ok' });
    expect(github.requestLog.list().length).toBeGreaterThan(0);
  });

  it('a token file on Azure DevOps', async () => {
    await service.create({ name: 'Fabrikam token file', scopeRef: adoSourceId(), purpose: 'api', kind: 'file', locator: write('ado.token', ADO_TOKEN) });
    const added = await sources.add({ platform: 'ado', edition: 'ado-services', url: adoUrl });
    expect(await poll(makeCycle(), added.source.id)).toMatchObject({ state: 'ok' });
  });

  it('a keychain item', async () => {
    await service.create({ name: 'Contoso keychain', scopeRef: ghSourceId(), purpose: 'api', kind: 'keychain', locator: 'contoso-github' });
    const added = await sources.add({ platform: 'github', edition: 'ghes', url: ghUrl });
    expect(await poll(makeCycle(), added.source.id)).toMatchObject({ state: 'ok' });
  });

  it('a signed-in gh', async () => {
    await service.create({ name: 'Contoso gh', scopeRef: ghSourceId(), purpose: 'api', kind: 'cli-login', locator: 'gh' });
    const added = await sources.add({ platform: 'github', edition: 'ghes', url: ghUrl });
    expect(await poll(makeCycle(), added.source.id)).toMatchObject({ state: 'ok' });
  });

  it('adds with the credential the user picked for this source, and then a poll reads with it', async () => {
    const picked = await service.create({ name: 'Picked', scopeRef: ghSourceId(), purpose: 'api', kind: 'file', locator: write('picked.token', GH_TOKEN) });
    const added = await sources.add({ platform: 'github', edition: 'ghes', url: ghUrl, credentialRef: picked.credential.id });
    expect(added.source.id).toBe(ghSourceId());
    expect(await poll(makeCycle(), added.source.id)).toMatchObject({ state: 'ok' });
  });

  it('refuses a picked credential scoped elsewhere: the add says no credential and the platform is never asked', async () => {
    const elsewhere = await service.create({ name: 'Elsewhere', scopeRef: adoSourceId(), purpose: 'api', kind: 'file', locator: write('elsewhere.token', GH_TOKEN) });
    await expect(sources.add({ platform: 'github', edition: 'ghes', url: ghUrl, credentialRef: elsewhere.credential.id })).rejects.toMatchObject({ code: 'no-credential' });
    expect(github.requestLog.list()).toEqual([]);
    expect(await sources.list()).toEqual([]);
  });

  it('with no credential set up, the add says so', async () => {
    await expect(sources.add({ platform: 'github', edition: 'ghes', url: ghUrl })).rejects.toMatchObject({ code: 'no-credential' });
  });
});

describe('a credential that stops working', () => {
  it('a replaced token file is used by the next poll with nothing to invalidate', async () => {
    const path = write('rotated.token', GH_TOKEN);
    await service.create({ name: 'Contoso token file', scopeRef: ghSourceId(), purpose: 'api', kind: 'file', locator: path });
    const added = await sources.add({ platform: 'github', edition: 'ghes', url: ghUrl });
    const cycle = makeCycle();
    expect(await poll(cycle, added.source.id)).toMatchObject({ state: 'ok' });
    write('rotated.token', 'mock-token-not-known');
    expect(await poll(cycle, added.source.id)).toMatchObject({ state: 'failed', waitFor: 'credential' });
    write('rotated.token', GH_TOKEN);
    expect(await poll(cycle, added.source.id)).toMatchObject({ state: 'ok' });
  });

  it('a token file that has gone makes the cycle wait for the credential, naming it and giving no path', async () => {
    const path = write('vanishing.token', GH_TOKEN);
    await service.create({ name: 'Contoso token file', scopeRef: ghSourceId(), purpose: 'api', kind: 'file', locator: path });
    const added = await sources.add({ platform: 'github', edition: 'ghes', url: ghUrl });
    rmSync(path);
    const outcome = await poll(makeCycle(), added.source.id).then((r) => r, (e: unknown) => e);
    expect(outcome).toMatchObject({ state: 'failed', waitFor: 'credential', reason: 'The credential "Contoso token file" is unavailable: the file is missing.' });
    expect(JSON.stringify(outcome)).not.toContain(dir);
  });

  it('a removed credential makes the next poll wait for one', async () => {
    const made = await service.create({ name: 'Contoso token file', scopeRef: ghSourceId(), purpose: 'api', kind: 'file', locator: write('removed.token', GH_TOKEN) });
    const added = await sources.add({ platform: 'github', edition: 'ghes', url: ghUrl });
    await service.remove(made.credential.id);
    await expect(poll(makeCycle(), added.source.id)).rejects.toMatchObject({ name: 'CycleError', code: 'no-credential' });
  });
});
