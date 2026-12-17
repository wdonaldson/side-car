import Fastify, { type FastifyInstance } from 'fastify';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mountRoutes } from '../../../api.js';
import { credentialHandlers } from '../api/handlers.js';
import { createFakeKeychain } from '../adapters/keychain.js';
import { createMemoryCredentialStore } from '../adapters/memory-credential-store.js';
import { createRunTool } from '../adapters/run-tool.js';
import { createCredentialsService, type CredentialsService } from '../app/service.js';

// F12 T012 (AC-F12-1.2): the routes behind Settings → Credentials, through the real route mounting (the body and reply schemas
// are checked as they are in the running app). A token-shaped value is built at run time. Every route refuses one without
// echoing it, and no reply or log line holds a secret.

const ghToken = `ghp_${'b'.repeat(36)}`;
const SRC = 'src-contoso-github';

let dir = '';
let tokenFile = '';
let app: FastifyInstance;
let service: CredentialsService;
let logs: string[] = [];

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'prdash-cred-routes-'));
  tokenFile = join(dir, 'contoso.token');
  writeFileSync(tokenFile, 'fake-file-token\n');
  chmodSync(tokenFile, 0o600);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

beforeEach(async () => {
  logs = [];
  let n = 0;
  const line = (...a: unknown[]): void => void logs.push(JSON.stringify(a));
  const log = { trace: line, debug: line, info: line, warn: line, error: line, fatal: line, child: () => log };
  service = createCredentialsService({
    store: createMemoryCredentialStore(), ownerId: 'OWNER', now: () => 1_700_000_000_000, ulid: () => `01TESTTESTTESTTESTTESTTE${String(++n).padStart(2, '0')}`,
    keychain: createFakeKeychain([]), run: createRunTool({ env: { PATH: process.env['PATH'] ?? '' } }), askpassPath: () => Promise.resolve('/data/askpass.sh'), log,
  });
  app = Fastify({ logger: false });
  mountRoutes(app, credentialHandlers({ service }));
  await app.ready();
  return async () => app.close();
});

const post = async (url: string, payload: unknown) => {
  const res = await app.inject({ method: 'POST', url: `/api/v1${url}`, payload: payload as object });
  return { status: res.statusCode, text: res.body, json: JSON.parse(res.body) as Record<string, unknown> };
};
const get = async (url: string) => {
  const res = await app.inject({ method: 'GET', url: `/api/v1${url}` });
  return { status: res.statusCode, text: res.body, json: JSON.parse(res.body) as Record<string, unknown> };
};
const body = (over: Record<string, unknown> = {}) => ({ name: 'Contoso token file', scopeRef: SRC, purpose: 'api', kind: 'file', locator: tokenFile, ...over });

describe('list, create, remove', () => {
  it('starts empty, then lists what was added, with no status until a test has run', async () => {
    expect((await get('/credentials')).json).toEqual({ credentials: [] });
    const made = await post('/credentials', body({ holder: 'shared', expiresAt: 1_800_000_000_000 }));
    expect(made.status).toBe(200);
    expect(made.json).toMatchObject({ name: 'Contoso token file', scopeRef: SRC, purpose: 'api', kind: 'file', locator: tokenFile, holder: 'shared', expiresAt: 1_800_000_000_000, createdAt: 1_700_000_000_000 });
    expect(made.json).not.toHaveProperty('status');
    const list = await get('/credentials');
    expect(list.json['credentials']).toEqual([made.json]);
  });

  it('shows the status once one is recorded, leaving out what the platform did not say', async () => {
    const made = (await post('/credentials', body())).json as { id: string };
    await service.recordStatus(made.id, { identityLogin: 'priya', lastTestAt: 5, lastResult: 'ok', lastResultDetail: 'Reads 4 organisations.' });
    const read = await get(`/credentials/status?id=${made.id}`);
    expect(read.json).toEqual({ identityLogin: 'priya', lastTestAt: 5, lastResult: 'ok', lastResultDetail: 'Reads 4 organisations.' });
    expect(((await get('/credentials')).json['credentials'] as { status: unknown }[])[0]?.status).toEqual(read.json);
  });

  it('answers an empty status for a credential nobody has tested, and 404 for one that does not exist', async () => {
    const made = (await post('/credentials', body())).json as { id: string };
    expect(await get(`/credentials/status?id=${made.id}`)).toMatchObject({ status: 200, json: {} });
    expect(await get('/credentials/status?id=01ABCDEFGHJKMNPQRSTVWXYZ99')).toMatchObject({ status: 404, json: { error: 'not-found' } });
  });

  it('removes one, and says so for one that is gone', async () => {
    const made = (await post('/credentials', body())).json as { id: string };
    expect(await post('/credentials/remove', { id: made.id })).toMatchObject({ status: 200, json: { removed: true } });
    expect((await get('/credentials')).json).toEqual({ credentials: [] });
    expect(await post('/credentials/remove', { id: made.id })).toMatchObject({ status: 404, json: { error: 'not-found' } });
  });

  it('answers a second credential for the same place with 409, and a bad field with 400, and the GitHub App with 422', async () => {
    await post('/credentials', body());
    expect(await post('/credentials', body({ name: 'Again' }))).toMatchObject({ status: 409, json: { error: 'duplicate' } });
    expect(await post('/credentials', body({ scopeRef: 'x', locator: 'relative' }))).toMatchObject({ status: 400, json: { error: 'invalid' } });
    expect(await post('/credentials', body({ scopeRef: 'y', kind: 'github-app', locator: '{}' }))).toMatchObject({ status: 422, json: { error: 'not-available' } });
    expect(await post('/credentials', { name: 'x' })).toMatchObject({ status: 400, json: { error: 'bad-request' } });
  });
});

describe('a secret is refused by every route, and never repeated (AC-F12-1.2)', () => {
  const every = ['name', 'scopeRef', 'locator'] as const;

  for (const field of every) {
    it(`create: a token in ${field}`, async () => {
      const r = await post('/credentials', body({ [field]: ghToken }));
      expect(r.status).toBe(422);
      expect(r.json).toEqual({ error: 'looks-like-secret', detail: 'That looks like a secret. Name where it is kept instead.' });
      expect(r.text).not.toContain('ghp_');
      expect((await get('/credentials')).json).toEqual({ credentials: [] });
      expect(logs.join('\n')).not.toContain('ghp_');
    });
  }

  it('create: a token in the locator of every kind', async () => {
    for (const [purpose, kind] of [['api', 'file'], ['api', 'keychain'], ['api', 'cli-login'], ['git', 'ssh-key'], ['git', 'ssh-agent'], ['git', 'api-token'], ['api', 'github-app']] as const) {
      const r = await post('/credentials', body({ purpose, kind, locator: ghToken }));
      expect(r.text).not.toContain('ghp_');
      expect([422]).toContain(r.status);
    }
  });

  it('create: a token in the expiry or the kind is a bad request that does not repeat it either', async () => {
    for (const bad of [{ kind: ghToken }, { purpose: ghToken }, { holder: ghToken }, { expiresAt: ghToken }, { extra: ghToken }]) {
      const r = await post('/credentials', body(bad));
      expect(r.status).toBe(400);
      expect(r.text).not.toContain('ghp_');
    }
  });

  it('remove and status: a token given as the id', async () => {
    const removed = await post('/credentials/remove', { id: ghToken });
    expect(removed.status).toBe(422);
    expect(removed.text).not.toContain('ghp_');
    const status = await get(`/credentials/status?id=${ghToken}`);
    expect(status.status).toBe(422);
    expect(status.text).not.toContain('ghp_');
  });
});

describe('what a reply may hold', () => {
  it('has the locator, which names where a secret is kept, and never a secret', async () => {
    const made = await post('/credentials', body());
    const list = await get('/credentials');
    for (const text of [made.text, list.text]) {
      expect(text).not.toContain('fake-file-token');
      expect(text).toContain(tokenFile);
    }
    expect(Object.keys(made.json).sort()).toEqual(['createdAt', 'holder', 'id', 'kind', 'locator', 'name', 'purpose', 'scopeRef']);
  });
});
