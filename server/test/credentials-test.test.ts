import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountRoutes } from '../src/api.js';
import { createAdoConnector, createGithubConnector } from '../src/sections/connectors/index.js';
import {
  createCredentialsService, createFakeKeychain, createMemoryCredentialStore, createRunTool, createSourceCredentials, credentialHandlers, installAskpass, type CredentialsService,
} from '../src/sections/credentials/index.js';
import {
  createSqliteSourceIdentityStore, createSqliteSourceStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db,
} from '../src/sections/storage/index.js';
import { createKeyScopeTree, createMemorySettingsStore, createSettings, createSettingsRegistry } from '../src/sections/settings/index.js';
import { SYNC_KEYS, adoPlatform, createExclusions, createSourcesService, githubPlatform, registerSyncSettings, sourceHandlers, type Exclusions, type SourcesService } from '../src/sections/sync/index.js';

// F12 T016 (AC-F12-2.1): Test on a source's credential, over both mocks. It signs in, reads what the token may do and when it
// expires, and (with a git credential) reads one repository with git; each is a named check with a phrase and what to do, and
// the outcome is recorded on the credential. Every phrase is the server's own: no platform text, and never a token.

const GH_TOKEN = 'mock-token-priya';
const ADO_TOKEN = 'mock-ado-pat-tomas';
const T0 = Date.UTC(2026, 2, 2, 10);

let dir = '';
let github: MockGithub;
let ado: MockAdo | undefined;
let db: Db;
let service: CredentialsService;
let sources: SourcesService;
let exclusions: Exclusions;
let app: FastifyInstance;
let ghUrl = '';
let counter = 0;

const write = (name: string, token: string): string => {
  const path = join(dir, name);
  writeFileSync(path, `${token}\n`, { mode: 0o600 });
  return path;
};

beforeEach(async () => {
  counter = 0;
  dir = mkdtempSync(join(tmpdir(), 'prdash-cred-test-'));
  const scenario = JSON.parse(JSON.stringify(loadScenario('default'))) as never;
  github = await createMockGithub({ scenario, logDestination: memoryDestination(), git: true });
  ghUrl = await github.listen(0);
  db = openMemoryStorage();
  const ulid = (): never => `01TESTTESTTESTTESTTESTTE${String(++counter).padStart(2, '0')}` as never;
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: () => T0, ulid, localDay: () => '2026-03-02' });
  const logs = createLoggerFactory({ destination: memoryDestination(), level: 'debug' });
  const run = createRunTool({ env: { PATH: process.env['PATH'] ?? '', HOME: dir }, });
  service = createCredentialsService({
    store: createMemoryCredentialStore(), ownerId: 'owner-1', now: () => T0, ulid, home: dir, run,
    keychain: createFakeKeychain([]), askpassPath: () => installAskpass(join(dir, 'askpass')),
  });
  const connectors = { list: () => [createGithubConnector({ logs }), createAdoConnector({ logs })] };
  // The exclusions a person sets in Sources, through the settings cascade, as sync and the real service read them.
  const keys = createSettingsRegistry();
  registerSyncSettings(keys);
  const principal = { id: 'owner-1' as never, kind: 'local' as const };
  const settings = createSettings({ registry: keys, store: createMemorySettingsStore(), tree: createKeyScopeTree(), clock: { now: () => T0, localDay: () => '2026-03-02' }, ids: { ulid: () => `S${++counter}` as never } });
  const sourceStore = createSqliteSourceStore({ db });
  exclusions = createExclusions({ settings, principal, sources: sourceStore });
  sources = createSourcesService({
    stores: { sources: sourceStore, identities: createSqliteSourceIdentityStore({ db }) }, unitOfWork: registry.forSection('sync'), connectors,
    platforms: [githubPlatform, adoPlatform], credentials: createSourceCredentials(service), credentialTesting: service, ownerId: 'owner-1', now: () => T0,
    excluded: async (scope) => (await settings.resolver.get<boolean>(SYNC_KEYS.excluded, scope, principal)).value,
  });
  app = Fastify({ logger: false });
  mountRoutes(app, [...credentialHandlers({ service }), ...sourceHandlers({ sources })]);
  await app.ready();
});
afterEach(async () => {
  await app.close();
  await github.close();
  await ado?.close();
  ado = undefined;
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const post = async (path: string, payload: unknown) => {
  const res = await app.inject({ method: 'POST', url: `/api/v1${path}`, payload: payload as object });
  return { status: res.statusCode, text: res.body, json: JSON.parse(res.body) as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
};
const ghSourceId = (): string => githubPlatform.sourceId('ghes', githubPlatform.normaliseUrl('ghes', ghUrl));

async function addGithubSource(token = GH_TOKEN, extra: { expiresAt?: number } = {}): Promise<{ sourceId: string; apiId: string; file: string }> {
  const file = write('gh.token', token);
  const made = await service.create({ name: 'Contoso token file', scopeRef: ghSourceId(), purpose: 'api', kind: 'file', locator: file, ...extra });
  const added = await post('/sources', { platform: 'github', edition: 'ghes', url: ghUrl });
  expect(added.status).toBe(200);
  return { sourceId: ghSourceId(), apiId: made.credential.id, file };
}

describe('Test on a credential that works', () => {
  it('GitHub: signs in, reads the scopes, finds no expiry, and records what it found @AC-F12-2.1', async () => {
    const { sourceId, apiId } = await addGithubSource();
    const r = await post('/sources/test', { id: sourceId });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ credentialId: apiId, result: 'ok', testedAt: T0 });
    expect(r.json['checks']).toEqual([
      { id: 'identity', ok: true, phrase: 'Signed in as priya-raman.' },
      { id: 'scopes', ok: true, phrase: 'It may do: repo, read:org.' },
      { id: 'expiry', ok: true, phrase: 'No expiry date is known.' },
    ]);
    expect(r.text).not.toContain(GH_TOKEN);
    expect(await service.status(apiId)).toMatchObject({ identityLogin: 'priya-raman', scopes: ['repo', 'read:org'], lastTestAt: T0, lastResult: 'ok', lastResultDetail: 'It works.', gitResult: 'not-run' });
  });

  it('Azure DevOps: signs in, and says the platform lists no scopes', async () => {
    const scenario = JSON.parse(JSON.stringify(loadScenario('default'))) as never;
    ado = await createMockAdo({ scenario, flavor: 'services', logDestination: memoryDestination() });
    const adoUrl = `${await ado.listen(0)}/contoso`;
    const id = adoPlatform.sourceId('ado-services', adoPlatform.normaliseUrl('ado-services', adoUrl));
    await service.create({ name: 'Fabrikam token file', scopeRef: id, purpose: 'api', kind: 'file', locator: write('ado.token', ADO_TOKEN) });
    expect((await post('/sources', { platform: 'ado', edition: 'ado-services', url: adoUrl })).status).toBe(200);
    const r = await post('/sources/test', { id });
    expect(r.json).toMatchObject({ result: 'ok' });
    expect(r.json['checks'].map((c: { id: string; ok: boolean }) => [c.id, c.ok])).toEqual([['identity', true], ['scopes', true], ['expiry', true]]);
    expect(r.json['checks'][1].phrase).toBe('The platform does not list what this token may do.');
  });

  it('reads one repository with a git credential: HTTPS with the API token, through the helper', async () => {
    const { sourceId, apiId } = await addGithubSource();
    const git = await service.create({ name: 'Contoso https', scopeRef: sourceId, purpose: 'git', kind: 'api-token', locator: apiId });
    const r = await post('/sources/test', { id: sourceId });
    expect(r.json).toMatchObject({ result: 'ok' });
    const gitCheck = r.json['checks'].find((c: { id: string }) => c.id === 'git');
    expect(gitCheck).toMatchObject({ ok: true, phrase: expect.stringMatching(/^Git can read contoso\//) });
    expect(r.text).not.toContain(GH_TOKEN);
    expect(await service.status(apiId)).toMatchObject({ gitResult: 'ok', gitRepo: expect.stringMatching(/^contoso\//) });
    expect(await service.status(git.credential.id)).toMatchObject({ lastResult: 'ok', gitResult: 'ok' });
  });
});

describe('Test on a credential that does not', () => {
  it('a token the platform does not know is rejected, with what to do, and the failure is recorded', async () => {
    const { sourceId, apiId, file } = await addGithubSource();
    write('gh.token', 'mock-token-not-known');
    expect(file).toContain('gh.token');
    const r = await post('/sources/test', { id: sourceId });
    expect(r.json).toMatchObject({ result: 'rejected' });
    expect(r.json['checks']).toEqual([{ id: 'identity', ok: false, phrase: 'The platform rejected this credential.', action: 'Renew the token, update where it is kept, then Test again.' }]);
    expect(r.text).not.toContain('mock-token-not-known');
    expect(await service.status(apiId)).toMatchObject({ lastResult: 'rejected', lastResultDetail: 'The platform rejected this credential.', identityLogin: null });
  });

  it('a token file that has gone is unavailable, named by the credential and not by its path', async () => {
    const { sourceId, apiId, file } = await addGithubSource();
    rmSync(file);
    const r = await post('/sources/test', { id: sourceId });
    expect(r.json).toMatchObject({ result: 'unavailable' });
    expect(r.json['checks'][0]).toMatchObject({ id: 'identity', ok: false, phrase: 'The credential "Contoso token file" is unavailable: the file is missing.' });
    expect(r.text).not.toContain(dir);
    expect(await service.status(apiId)).toMatchObject({ lastResult: 'unavailable' });
  });

  it('an expiry date the user recorded that has passed fails the expiry check', async () => {
    const { sourceId, apiId } = await addGithubSource(GH_TOKEN, { expiresAt: Date.UTC(2026, 1, 1) });
    const r = await post('/sources/test', { id: sourceId });
    expect(r.json).toMatchObject({ result: 'rejected' });
    expect(r.json['checks'].find((c: { id: string }) => c.id === 'expiry')).toMatchObject({ ok: false, phrase: 'It expired on 2026-02-01.', action: expect.stringContaining('Renew') });
    expect(await service.status(apiId)).toMatchObject({ lastResult: 'rejected' });
  });

  it('a platform that cannot be reached says so', async () => {
    const { sourceId } = await addGithubSource();
    github.faults.add({ kind: 'offline', mode: 'reset' });
    const r = await post('/sources/test', { id: sourceId });
    expect(r.json).toMatchObject({ result: 'unreachable' });
    expect(r.json['checks'][0]).toMatchObject({ id: 'identity', ok: false, phrase: 'The platform could not be reached.' });
  });

  it('a token that single sign-on has not authorised says so at sign-in, with what to do, and the result is recorded @AC-F12-2.1', async () => {
    const { sourceId, apiId } = await addGithubSource();
    github.faults.add({ kind: 'sso-required', pathPrefix: '/user' });
    const r = await post('/sources/test', { id: sourceId });
    expect(r.json).toMatchObject({ result: 'sso-required' });
    expect(r.json['checks'][0]).toMatchObject({ id: 'identity', ok: false, phrase: expect.stringMatching(/requires single sign-on for this token\.$/), action: expect.stringMatching(/^Authorise the token for .+ in your account settings, then Test again\.$/) });
    expect(r.text).not.toContain('mock-token-priya');
    expect(await service.status(apiId)).toMatchObject({ lastResult: 'sso-required' });
  });

  it('an organisation that needs single sign-on is named, with what to do, once discovery has seen it @AC-F12-2.1', async () => {
    const { sourceId, apiId } = await addGithubSource();
    github.faults.add({ kind: 'sso-required', org: 'contoso', pathPrefix: '/orgs/contoso/repos' });
    expect((await post('/sources/rediscover', { id: sourceId })).status).toBe(200);
    const r = await post('/sources/test', { id: sourceId });
    expect(r.json).toMatchObject({ result: 'sso-required' });
    const access = r.json['checks'].find((c: { id: string }) => c.id === 'access');
    expect(access).toEqual({ id: 'access', ok: false, phrase: 'The organisation contoso requires single sign-on for this token.', action: 'Authorise the token for contoso in your account settings, then Test again.' });
    expect(r.json['checks'][0]).toMatchObject({ id: 'identity', ok: true });
    expect(await service.status(apiId)).toMatchObject({ lastResult: 'sso-required', lastResultDetail: 'The organisation contoso requires single sign-on for this token.' });
  });

  it('a repository the token cannot read is named, with what to do @AC-F12-2.1', async () => {
    const { sourceId, apiId } = await addGithubSource();
    github.faults.add({ kind: 'server-error', status: 403 as never, pathPrefix: '/orgs/contoso/repos' });
    expect((await post('/sources/rediscover', { id: sourceId })).status).toBe(200);
    const r = await post('/sources/test', { id: sourceId });
    expect(r.json).toMatchObject({ result: 'no-access' });
    const access = r.json['checks'].find((c: { id: string }) => c.id === 'access');
    expect(access).toEqual({ id: 'access', ok: false, phrase: 'This credential cannot read contoso.', action: 'Ask for access to it, or exclude it from this source, then Test again.' });
    expect(await service.status(apiId)).toMatchObject({ lastResult: 'no-access', lastResultDetail: 'This credential cannot read contoso.' });
  });

  it('authorising the token for the organisation clears the failure, without a rediscovery first @AC-F12-2.1', async () => {
    const { sourceId, apiId } = await addGithubSource();
    github.faults.add({ kind: 'sso-required', org: 'contoso', pathPrefix: '/orgs/contoso/repos' });
    expect((await post('/sources/rediscover', { id: sourceId })).status).toBe(200);
    const failing = await post('/sources/test', { id: sourceId });
    expect(failing.json).toMatchObject({ result: 'sso-required' });
    expect(failing.json['checks'].find((c: { id: string }) => c.id === 'access').phrase).toContain('contoso');
    // The person does what the message says: the platform now accepts the token for the organisation.
    github.faults.clear();
    const passing = await post('/sources/test', { id: sourceId });
    expect(passing.json['result']).toBe('ok');
    expect(passing.json['checks'].map((c: { id: string }) => c.id)).not.toContain('access');
    expect(await service.status(apiId)).toMatchObject({ lastResult: 'ok' });
    // What Test asked the platform is what is stored now, too.
    expect((await sources.get(sourceId))?.nodes.filter((n) => n.access !== 'ok')).toEqual([]);
  });

  it('excluding the place the token cannot read clears the failure @AC-F12-2.1', async () => {
    const { sourceId } = await addGithubSource();
    github.faults.add({ kind: 'server-error', status: 403 as never, pathPrefix: '/orgs/contoso/repos' });
    expect((await post('/sources/rediscover', { id: sourceId })).status).toBe(200);
    const failing = await post('/sources/test', { id: sourceId });
    expect(failing.json).toMatchObject({ result: 'no-access' });
    // The person excludes it, as the message offers: the platform is still refusing it, and Test no longer counts it.
    const place = (await sources.get(sourceId))?.nodes.find((n) => n.access === 'no-access');
    expect(place?.name).toBe('contoso');
    await exclusions.set(sourceId, place?.naturalKey as string, true);
    const passing = await post('/sources/test', { id: sourceId });
    expect(passing.json['result']).toBe('ok');
    expect(passing.json['checks'].map((c: { id: string }) => c.id)).not.toContain('access');
    // Including it again brings the failure back.
    await exclusions.set(sourceId, place?.naturalKey as string, false);
    expect((await post('/sources/test', { id: sourceId })).json['result']).toBe('no-access');
  });

  it('a limit met while asking again is said to be a limit, not an unreadable place @AC-F12-2.1', async () => {
    const { sourceId, apiId } = await addGithubSource();
    github.faults.add({ kind: 'sso-required', org: 'contoso', pathPrefix: '/orgs/contoso/repos' });
    expect((await post('/sources/rediscover', { id: sourceId })).status).toBe(200);
    github.faults.clear();
    github.faults.add({ kind: 'primary-rate-limit', pathPrefix: '/orgs/contoso/repos' });
    const r = await post('/sources/test', { id: sourceId });
    expect(r.json['result']).toBe('rate-limited');
    expect((await service.status(apiId))?.lastResult ?? null).toBeNull(); // a limit says nothing about the credential: nothing is recorded
  });

  it('a rate limit is said to be a rate limit, with when to try again, and nothing is recorded against the credential', async () => {
    const { sourceId, apiId } = await addGithubSource();
    github.faults.add({ kind: 'primary-rate-limit' });
    const r = await post('/sources/test', { id: sourceId });
    expect(r.status).toBe(200);
    expect(r.json['result']).toBe('rate-limited');
    expect(r.json['checks']).toHaveLength(1);
    expect(r.json['checks'][0]).toMatchObject({ id: 'identity', ok: false, action: 'Wait, then Test again.' });
    expect(r.json['checks'][0].phrase).toMatch(/^The platform is limiting requests, so this could not be tested\.( It allows more at \d\d:\d\d UTC\.)?$/);
    expect(r.json['checks'][0].phrase).not.toMatch(/reached|network/);
    if (r.json['retryAt'] !== undefined) expect(typeof r.json['retryAt']).toBe('number');
    expect((await service.status(apiId))?.lastResult).toBeUndefined();
  });

  it('a git credential that cannot read the repository fails the git check, named, in the probe’s own words', async () => {
    const { sourceId, apiId } = await addGithubSource();
    const keyless = join(dir, 'no-such-key');
    await service.create({ name: 'Contoso ssh key', scopeRef: sourceId, purpose: 'git', kind: 'ssh-key', locator: keyless });
    const r = await post('/sources/test', { id: sourceId });
    expect(r.json['result']).toBe('git-failed');
    const gitCheck = r.json['checks'].find((c: { id: string }) => c.id === 'git');
    expect(gitCheck).toMatchObject({ ok: false, action: 'Fix the git credential, then Test again.' });
    expect(gitCheck.phrase).toMatch(/^Git cannot read contoso\/[^:]+: /);
    expect(r.text).not.toContain(dir);
    expect(await service.status(apiId)).toMatchObject({ lastResult: 'git-failed', gitResult: 'failed' });
  });
});

describe('Test, refused', () => {
  it('says there is no credential when none is set up, and not found for a source that is not there', async () => {
    const { sourceId, apiId } = await addGithubSource();
    await service.remove(apiId);
    expect(await post('/sources/test', { id: sourceId })).toMatchObject({ status: 409, json: { error: 'no-credential' } });
    expect(await post('/sources/test', { id: 'gh:nowhere.example' })).toMatchObject({ status: 404, json: { error: 'not-found' } });
  });

  it('is unsupported where the service cannot record a result', async () => {
    const { sourceId } = await addGithubSource();
    const registry = createUnitOfWork(db);
    const bare = createSourcesService({
      stores: { sources: createSqliteSourceStore({ db }), identities: createSqliteSourceIdentityStore({ db }) }, unitOfWork: registry.forSection('sync'), connectors: { list: () => [] },
      platforms: [githubPlatform], credentials: createSourceCredentials(service), ownerId: 'owner-1', now: () => T0,
    });
    await expect(bare.test(sourceId)).rejects.toMatchObject({ code: 'unsupported' });
  });
});
