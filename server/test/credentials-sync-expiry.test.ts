import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SourceRef } from '@prdash/contracts';
import { createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createGithubConnector } from '../src/sections/connectors/index.js';
import { createCredentialsService, createFakeKeychain, createMemoryCredentialStore, createRunTool, createSourceCredentials, installAskpass, type CredentialsService } from '../src/sections/credentials/index.js';
import { createSqliteSourceIdentityStore, createSqliteSourceStore, openMemoryStorage, type Db } from '../src/sections/storage/index.js';
import { createIdentityCapture, githubPlatform } from '../src/sections/sync/index.js';

// F12 T036 (AC-F12-4.2): a sync cycle reads the identity, and the date the platform says the token ends is recorded on the
// credential, so the expiry warning follows the platform without a Test. The mock GitHub reports a token that ends ten days after
// its fixed clock; the service clock is the same instant.

const NOW = Date.parse('2026-03-02T10:00:00Z');
const DAY = 86_400_000;
const TOKEN = 'mock-token-priya';

let dir = '';
let github: MockGithub;
let db: Db;
let service: CredentialsService;
let src: SourceRef;
let sourceId = '';

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'prdash-cred-expiry-'));
  const scenario = JSON.parse(JSON.stringify(loadScenario('default'))) as { tokens: { value: string; expiresAt?: string }[] };
  const priya = scenario.tokens.find((t) => t.value === TOKEN);
  if (priya === undefined) throw new Error('the default scenario has no priya token');
  priya.expiresAt = new Date(NOW + 10 * DAY).toISOString().replace(/\.\d{3}Z$/, 'Z');
  github = await createMockGithub({ scenario: scenario as never, logDestination: memoryDestination() });
  const url = await github.listen(0);
  sourceId = githubPlatform.sourceId('ghes', githubPlatform.normaliseUrl('ghes', url));
  src = { sourceId, baseUrl: githubPlatform.normaliseUrl('ghes', url), edition: 'ghes' } as SourceRef;
  db = openMemoryStorage();
  await createSqliteSourceStore({ db }).put({ id: sourceId, ownerId: 'owner-1', platform: 'github', baseUrl: src.baseUrl, edition: 'ghes', displayName: 'ghe.contoso.test', addedAt: NOW, lastDiscoveredAt: NOW, access: 'ok' });
  const file = join(dir, 'gh.token');
  writeFileSync(file, `${TOKEN}\n`, { mode: 0o600 });
  let n = 0;
  service = createCredentialsService({
    store: createMemoryCredentialStore(), ownerId: 'owner-1', now: () => NOW, ulid: () => `01TESTTESTTESTTESTTESTTE${String(++n).padStart(2, '0')}` as never, home: dir,
    run: createRunTool({ env: { PATH: join(dir, 'no-tools'), HOME: dir } }), keychain: createFakeKeychain([]), askpassPath: () => installAskpass(join(dir, 'askpass')),
  });
  await service.create({ name: 'Contoso token file', scopeRef: sourceId, purpose: 'api', kind: 'file', locator: file });
});
afterEach(async () => {
  await github.close();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

async function cycleReads() {
  const logs = createLoggerFactory({ destination: memoryDestination(), level: 'debug' });
  const tokens = await createSourceCredentials(service).tokenSource(src);
  if (tokens === undefined) throw new Error('no token source');
  return createGithubConnector({ logs }).create(src, tokens).reads;
}

describe('the platform expiry recorded by a sync cycle', () => {
  it('records the date the platform reports, and the credential is then an expiring one @AC-F12-4.2', async () => {
    const capture = createIdentityCapture({ stores: { identities: createSqliteSourceIdentityStore({ db }) }, credentials: service, now: () => NOW });
    expect(await service.expiringCredentials(NOW)).toEqual([]);
    expect((await capture.run(src, await cycleReads())).identity).toBe('recorded');
    const api = await service.find(sourceId, 'api');
    expect(await service.status(api?.id ?? '')).toMatchObject({ expiresAt: NOW + 10 * DAY, identityLogin: null });
    expect(await service.expiringCredentials(NOW)).toMatchObject([{ credentialId: api?.id, state: 'expiring', daysLeft: 10, expiresAt: NOW + 10 * DAY }]);
  });

  it('writes nothing when the date has not changed, and records the new one when it has', async () => {
    const writes: unknown[] = [];
    const watched = { ...service, find: service.find, status: service.status, recordStatus: (id: string, patch: Parameters<CredentialsService['recordStatus']>[1]) => (writes.push(patch), service.recordStatus(id, patch)) };
    const capture = createIdentityCapture({ stores: { identities: createSqliteSourceIdentityStore({ db }) }, credentials: watched, now: () => NOW });
    await capture.run(src, await cycleReads());
    await capture.run(src, await cycleReads());
    expect(writes).toEqual([{ expiresAt: NOW + 10 * DAY }]);
    const api = await service.find(sourceId, 'api');
    await service.recordStatus(api?.id ?? '', { expiresAt: NOW + 3 * DAY }); // an older date, as an earlier cycle might have left
    await capture.run(src, await cycleReads());
    expect((await service.status(api?.id ?? ''))?.expiresAt).toBe(NOW + 10 * DAY);
  });

  it('a platform that reports no date leaves the credential as it was, and a failing record never stops the cycle', async () => {
    const quiet = createIdentityCapture({ stores: { identities: createSqliteSourceIdentityStore({ db }) }, credentials: service, now: () => NOW });
    const reads = await cycleReads();
    const bare = { ...reads, getIdentity: async () => ({ ...(await reads.getIdentity()), tokenExpiresAt: undefined }) };
    const api = await service.find(sourceId, 'api');
    await service.recordStatus(api?.id ?? '', { expiresAt: NOW + 30 * DAY });
    expect((await quiet.run(src, bare as never)).identity).toBe('recorded');
    expect((await service.status(api?.id ?? ''))?.expiresAt).toBe(NOW + 30 * DAY);

    const broken = createIdentityCapture({ stores: { identities: createSqliteSourceIdentityStore({ db }) }, credentials: { ...service, find: () => Promise.reject(new Error('down')) }, now: () => NOW });
    expect((await broken.run(src, await cycleReads())).identity).toBe('recorded');
  });
});
