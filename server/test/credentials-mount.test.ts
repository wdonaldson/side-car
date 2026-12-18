import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REVIEW_ENGINE_CONTRACT_VERSION, type ReviewEngine } from '@prdash/contracts';
import { createLoggerFactory, createRegistry, memoryDestination } from '@prdash/core';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { tokenCookieName, createApiClient } from '@prdash/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createRegistrations } from '../src/registrations.js';
import { createGithubConnector } from '../src/sections/connectors/index.js';
import { startService, startWorker, type WorkerHandle } from '../src/sections/service/process.js';
import { MIGRATIONS, openStorage } from '../src/sections/storage/index.js';
import { githubPlatform } from '../src/sections/sync/index.js';
import { serviceCompose } from '../src/service-handlers.js';
import { workerCompose } from '../src/worker-handlers.js';

// F12 T014 (AC-F12-1.1): the credentials section is mounted in the running service and in the worker. A token file is set up
// through the credentials routes, a source is added through the sources routes, and the worker's scheduled poll reads it with
// that token, with no test double for the credentials. Neither the replies nor the logs ever hold the token. (This is the
// wiring half of F01's T036 and T042.)

const LAUNCH = 'launch-token-0123456789';
const SAT = Date.parse('2026-03-07T15:00:00Z');
const MOCK_TOKEN = 'mock-token-priya';

const dirs: string[] = [];
const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  while (closers.length > 0) await closers.pop()?.();
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

/**
 * What the app's own environment is in these tests: no program of the machine can be found on PATH and the home is the test's
 * folder, so no test can reach a real `gh`, `az` or keychain, or leave anything of theirs behind.
 */
const hermetic = (dir: string): NodeJS.ProcessEnv => ({ PATH: join(dir, 'no-tools'), HOME: dir });

async function rig() {
  const dir = mkdtempSync(join(tmpdir(), 'prdash-cred-mount-'));
  dirs.push(dir);
  const clock = { now: SAT };
  const migrated = await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => clock.now });
  migrated.db.close();

  const mock: MockGithub = await createMockGithub({ scenario: JSON.parse(JSON.stringify(loadScenario('default'))), logDestination: memoryDestination() });
  closers.push(() => mock.close());
  const url = await mock.listen(0);
  const tokenFile = join(dir, 'contoso.token');
  writeFileSync(tokenFile, `${MOCK_TOKEN}\n`, { mode: 0o600 });

  const written: string[] = [];
  const destination = { write: (line: string) => void written.push(line) };
  const { settingKeys } = await createRegistrations({});
  const logs = createLoggerFactory({ destination, level: 'debug' });
  const connectors = { list: () => [createGithubConnector({ logs })] };
  const worker: WorkerHandle = await startWorker({
    dataDir: dir, appVersion: '0.0.1', now: () => clock.now, logs,
    schedule: () => () => undefined, processes: { alive: (pid) => pid === process.pid, startedAt: () => undefined, killGroup: () => undefined },
    // No `credentials` here: the worker builds the real ones from its database.
    compose: workerCompose({ engines: createRegistry<ReviewEngine>({ contract: 'review-engine', hostVersion: REVIEW_ENGINE_CONTRACT_VERSION }), settingKeys, connectors, env: hermetic(dir), now: () => clock.now }),
  });
  closers.push(() => worker.stop({ graceMs: 0 }));
  const service = await startService({
    dataDir: dir, token: LAUNCH, port: 0, webRoot: '/nonexistent-web-root', now: () => clock.now, appVersion: '0.0.1', logs,
    compose: serviceCompose({ settingKeys, connectors, env: hermetic(dir), home: dir, now: () => clock.now }),
  });
  closers.push(() => service.stop());
  const base = new URL(service.url).origin;
  const headers = { cookie: `${tokenCookieName(Number(new URL(base).port))}=${LAUNCH}`, 'content-type': 'application/json' };
  const post = async (path: string, body: unknown) => {
    const res = await fetch(`${base}/api/v1${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
    return { status: res.status, text: await res.text() };
  };
  const get = async (path: string) => {
    const res = await fetch(`${base}/api/v1${path}`, { headers });
    return { status: res.status, text: await res.text() };
  };
  const api = createApiClient({ fetch: ((path: string, init?: RequestInit) => fetch(`${base}${path}`, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), cookie: `${tokenCookieName(Number(new URL(base).port))}=${LAUNCH}` } })) as typeof fetch });
  const settle = async (): Promise<void> => { for (let i = 0; i < 5; i += 1) { await worker.poll(); await worker.idle(); } };
  const sourceId = githubPlatform.sourceId('ghes', githubPlatform.normaliseUrl('ghes', url));
  return { dir, mock, url, tokenFile, written, post, get, api, settle, sourceId, clock };
}

describe('a credential set up in the running service reaches the worker\'s sync', () => {
  it('adds a token file, adds the source through the mock, and a Sync now is read with that token @AC-F12-1.1', async () => {
    const r = await rig();
    const made = await r.post('/credentials', { name: 'Contoso token file', scopeRef: r.sourceId, purpose: 'api', kind: 'file', locator: r.tokenFile });
    expect(made.status).toBe(200);
    const added = await r.post('/sources', { platform: 'github', edition: 'ghes', url: r.url });
    expect(added.status).toBe(200);
    expect(JSON.parse(added.text)).toMatchObject({ id: r.sourceId, identity: { login: expect.any(String) } });

    expect(await r.api.syncNow({ sourceId: r.sourceId })).toEqual({ sources: [{ sourceId: r.sourceId, outcome: 'started' }] });
    await r.settle();
    expect((await r.api.syncStatus()).sources[0]).toMatchObject({ sourceId: r.sourceId, state: 'synced', lastGoodSyncAt: r.clock.now });
    expect(r.mock.requestLog.list().length).toBeGreaterThan(0);
    expect(r.mock.writeLog.list()).toEqual([]);
  });

  it('says there is no credential when none is set up, and the source is not added', async () => {
    const r = await rig();
    const added = await r.post('/sources', { platform: 'github', edition: 'ghes', url: r.url });
    expect(added.status).toBe(409);
    expect(JSON.parse(added.text)).toMatchObject({ error: 'no-credential' });
    expect(JSON.parse((await r.get('/sources')).text)).toEqual({ sources: [] });
  });

  it('refuses a token typed into the form, and no reply, log line or file of the data folder holds the token @AC-F12-1.2', async () => {
    const r = await rig();
    const pasted = `ghp_${'c'.repeat(36)}`;
    const refused = await r.post('/credentials', { name: 'Pasted', scopeRef: r.sourceId, purpose: 'api', kind: 'file', locator: pasted });
    expect(refused.status).toBe(422);
    expect(refused.text).not.toContain(pasted);
    await r.post('/credentials', { name: 'Contoso token file', scopeRef: r.sourceId, purpose: 'api', kind: 'file', locator: r.tokenFile });
    await r.post('/sources', { platform: 'github', edition: 'ghes', url: r.url });
    await r.api.syncNow({ sourceId: r.sourceId });
    await r.settle();
    const everything = [refused.text, (await r.get('/credentials')).text, (await r.get('/sources')).text, ...r.written].join('\n');
    expect(everything).not.toContain(pasted);
    expect(everything).not.toContain(MOCK_TOKEN);
  });

  it('says which credential cannot be read, by name and without its path, when the file goes', async () => {
    const r = await rig();
    await r.post('/credentials', { name: 'Contoso token file', scopeRef: r.sourceId, purpose: 'api', kind: 'file', locator: r.tokenFile });
    await r.post('/sources', { platform: 'github', edition: 'ghes', url: r.url });
    await r.api.syncNow({ sourceId: r.sourceId });
    await r.settle();
    expect((await r.api.syncStatus()).sources[0]).toMatchObject({ state: 'synced' });
    rmSync(r.tokenFile);
    r.clock.now += 10 * 60_000;
    await r.api.syncNow({ sourceId: r.sourceId });
    await r.settle();
    expect((await r.api.syncStatus()).sources[0]).toMatchObject({ state: 'failed', reason: 'The credential "Contoso token file" is unavailable: the file is missing.' });
  });
});

describe('a credential that cannot be read, when a source is added or read again (#605)', () => {
  const GONE = { error: 'credential-unavailable', detail: 'The credential "Contoso token file" is unavailable: the file is missing.' };

  it('add says which credential cannot be read, answers 422 and adds nothing', async () => {
    const r = await rig();
    await r.post('/credentials', { name: 'Contoso token file', scopeRef: r.sourceId, purpose: 'api', kind: 'file', locator: r.tokenFile });
    rmSync(r.tokenFile);
    const added = await r.post('/sources', { platform: 'github', edition: 'ghes', url: r.url });
    expect(added.status).toBe(422);
    expect(JSON.parse(added.text)).toMatchObject(GONE);
    expect(added.text).not.toContain(r.dir);
    expect(JSON.parse((await r.get('/sources')).text)).toEqual({ sources: [] });
    expect(r.mock.requestLog.list()).toEqual([]);
  });

  it('rediscover says the same, keeps what was stored, and does not change the source\'s access', async () => {
    const r = await rig();
    await r.post('/credentials', { name: 'Contoso token file', scopeRef: r.sourceId, purpose: 'api', kind: 'file', locator: r.tokenFile });
    const added = JSON.parse((await r.post('/sources', { platform: 'github', edition: 'ghes', url: r.url })).text) as { nodes: unknown[]; access: string };
    expect(added.nodes.length).toBeGreaterThan(0);
    rmSync(r.tokenFile);
    const again = await r.post('/sources/rediscover', { id: r.sourceId });
    expect(again.status).toBe(422);
    expect(JSON.parse(again.text)).toMatchObject(GONE);
    expect(again.text).not.toContain(r.dir);
    const kept = (JSON.parse((await r.get('/sources')).text) as { sources: { nodes: unknown[]; access: string }[] }).sources[0];
    expect(kept?.nodes).toHaveLength(added.nodes.length);
    expect(kept?.access).toBe(added.access);
  });
});
