import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REVIEW_ENGINE_CONTRACT_VERSION, type ReviewEngine, type Ulid } from '@prdash/contracts';
import { Secret, createLoggerFactory, createRegistry, memoryDestination } from '@prdash/core';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { LIVE_PATH, LOOPBACK_HOST, tokenCookieName, TOKEN_PARAM, createApiClient, type LiveMessage } from '@prdash/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createRegistrations } from '../src/registrations.js';
import { createGithubConnector } from '../src/sections/connectors/index.js';
import { startService, startWorker, type ServiceHandle, type WorkerHandle } from '../src/sections/service/process.js';
import { MIGRATIONS, createSqliteSourceIdentityStore, createSqliteSourceStore, createUnitOfWork, openStorage, readPrincipalId, registerStorageRepositories } from '../src/sections/storage/index.js';
import { createSourcesService, githubPlatform, type SourceCredentials } from '../src/sections/sync/index.js';
import { serviceCompose } from '../src/service-handlers.js';
import { workerCompose } from '../src/worker-handlers.js';

// F01 T041: the running service serves the sync status, Sync now and the live channel from the database. The real service
// (`startService`) and a real worker share a real data directory; a mock GitHub stands in for the platform. The service holds no
// credential: only the worker's token source reaches the platform.

const TOKEN = 'launch-token-0123456789';
const SAT = Date.parse('2026-03-07T15:00:00Z'); // Saturday: outside the default active hours

const dirs: string[] = [];
const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  while (closers.length > 0) await closers.pop()?.();
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

const tmp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'prdash-service-sync-'));
  dirs.push(dir);
  return dir;
};

async function service(dir: string, clock: { now: number }): Promise<{ handle: ServiceHandle; base: string; api: ReturnType<typeof createApiClient> }> {
  const { settingKeys } = await createRegistrations({});
  const handle = await startService({
    dataDir: dir, token: TOKEN, port: 0, webRoot: '/nonexistent-web-root', now: () => clock.now, appVersion: '0.0.1',
    logs: createLoggerFactory({ destination: memoryDestination() }),
    compose: serviceCompose({ settingKeys, now: () => clock.now }),
  });
  closers.push(() => handle.stop());
  const base = new URL(handle.url).origin;
  const api = createApiClient({ fetch: ((path: string, init?: RequestInit) => fetch(`${base}${path}`, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), cookie: `${tokenCookieName(Number(new URL(base).port))}=${TOKEN}` } })) as typeof fetch });
  return { handle, base, api };
}

describe('the running service, with no database yet', () => {
  it('serves what it always did and mounts no sync route', async () => {
    const dir = tmp();
    const { base } = await service(dir, { now: SAT });
    const cookie = { cookie: `${tokenCookieName(Number(new URL(base).port))}=${TOKEN}` };
    expect((await fetch(`${base}/api/health`, { headers: cookie })).status).toBe(200);
    expect((await fetch(`${base}/api/v1/sync/status`, { headers: cookie })).status).toBe(404);
  });
});

describe('the running service, with a worker on the same data directory', () => {
  async function rig() {
    const dir = tmp();
    const clock = { now: SAT };
    const migrated = await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => clock.now });
    const owner = readPrincipalId(migrated.db) as Ulid;
    migrated.db.close();

    const mock: MockGithub = await createMockGithub({ scenario: JSON.parse(JSON.stringify(loadScenario('default'))), logDestination: memoryDestination() });
    closers.push(() => mock.close());
    const url = await mock.listen(0);

    const { settingKeys } = await createRegistrations({});
    const logs = createLoggerFactory({ destination: memoryDestination() });
    const connectors = { list: () => [createGithubConnector({ logs })] };
    const credentials: SourceCredentials = { tokenSource: () => ({ getToken: () => Promise.resolve(new Secret('mock-token-priya')) }) };
    let sourceDb!: Awaited<ReturnType<typeof openStorage>>['db'];
    const worker: WorkerHandle = await startWorker({
      dataDir: dir, appVersion: '0.0.1', now: () => clock.now, logs,
      schedule: () => () => undefined, processes: { alive: (pid) => pid === process.pid, startedAt: () => undefined, killGroup: () => undefined },
      compose: (ctx) => { sourceDb = ctx.db; return workerCompose({ engines: createRegistry<ReviewEngine>({ contract: 'review-engine', hostVersion: REVIEW_ENGINE_CONTRACT_VERSION }), settingKeys, connectors, credentials, now: () => clock.now })(ctx); },
    });
    closers.push(() => worker.stop({ graceMs: 0 }));

    const registry = createUnitOfWork(sourceDb);
    registerStorageRepositories(registry, { now: () => clock.now, ulid: () => `U${Math.random().toString(36).slice(2)}` as never, localDay: () => '2026-03-07' });
    const sources = createSourcesService({
      stores: { sources: createSqliteSourceStore({ db: sourceDb }), identities: createSqliteSourceIdentityStore({ db: sourceDb }) }, unitOfWork: registry.forSection('sync'), connectors, platforms: [githubPlatform], credentials, ownerId: owner, now: () => clock.now,
    });
    const sourceId = (await sources.add({ platform: 'github', edition: 'ghes', url })).source.id;
    const svc = await service(dir, clock);
    const settle = async (): Promise<void> => { for (let i = 0; i < 5; i += 1) { await worker.poll(); await worker.idle(); } };
    return { ...svc, worker, mock, clock, sourceId, settle, owner, dir };
  }

  it('answers the status, runs Sync now through the worker, and says synced afterwards @AC-F01-2.2', async () => {
    const r = await rig();
    expect((await r.api.syncStatus()).sources).toEqual([expect.objectContaining({ sourceId: r.sourceId, state: 'never' })]);
    expect(await r.api.syncNow({ sourceId: r.sourceId })).toEqual({ sources: [{ sourceId: r.sourceId, outcome: 'started' }] });
    await r.settle();
    expect((await r.api.syncStatus()).sources[0]).toMatchObject({ sourceId: r.sourceId, state: 'synced', lastGoodSyncAt: r.clock.now });
    expect(r.mock.writeLog.list()).toEqual([]);
  });

  it('says no-source on a clean folder, first-sync before the first poll, then ready with the open count @AC-F18-8.2 @AC-F18-8.3 @AC-F18-8.6', async () => {
    const empty = await service(tmp(), { now: SAT });
    // A folder with no database yet mounts no sync route, so the data state is not there to read: the service starts and answers 404.
    expect((await fetch(`${empty.base}/api/v1/data-state`, { headers: { cookie: `${tokenCookieName(Number(new URL(empty.base).port))}=${TOKEN}` } })).status).toBe(404);

    const dir = tmp();
    (await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => SAT })).db.close();
    const none = await service(dir, { now: SAT });
    expect(await none.api.dataState()).toEqual({ phase: 'no-source', sources: [], openPrs: null });

    const r = await rig();
    const before = await r.api.dataState();
    expect(before).toMatchObject({ phase: 'first-sync', openPrs: null });
    expect(before.sources).toEqual([expect.objectContaining({ sourceId: r.sourceId, state: 'never', credential: 'unknown' })]);
    await r.api.syncNow({ sourceId: r.sourceId });
    await r.settle();
    const after = await r.api.dataState();
    expect(after.phase).toBe('ready');
    expect(after.sources[0]).toMatchObject({ sourceId: r.sourceId, state: 'synced', credential: 'ok' });
    expect(after.openPrs).toBeGreaterThan(0);
    expect(r.mock.writeLog.list()).toEqual([]);
  });

  it('refuses the data state without the launch token @AC-F18-8.6', async () => {
    const r = await rig();
    expect((await fetch(`${r.base}/api/v1/data-state`)).status).toBe(401);
  });

  it('tells an open browser to read again over the live channel, from the same database @AC-F01-2.1', async () => {
    const r = await rig();
    const port = new URL(r.base).port;
    const socket = new WebSocket(`ws://${LOOPBACK_HOST}:${port}${LIVE_PATH}?${TOKEN_PARAM}=${TOKEN}`);
    const messages: LiveMessage[] = [];
    socket.addEventListener('message', (e) => messages.push(JSON.parse(String(e.data)) as LiveMessage));
    await expect.poll(() => messages.some((m) => m.type === 'hello')).toBe(true);
    await r.api.syncNow({ sourceId: r.sourceId });
    await r.settle();
    await expect.poll(() => messages.some((m) => m.type === 'invalidate' && m.keys.includes('sync.status')), { timeout: 2000 }).toBe(true);
    socket.close();
  });

  it('starts with the network down without asking the platform anything, and answers from what is cached @AC-F01-3.2', async () => {
    const r = await rig();
    await r.api.syncNow({ sourceId: r.sourceId });
    await r.settle();
    await r.handle.stop();

    r.mock.faults.add({ kind: 'offline', mode: 'reset' });
    const asked = r.mock.requestLog.list().length;
    const began = Date.now();
    const again = await service(r.dir, r.clock);
    const status = await again.api.syncStatus();
    expect(Date.now() - began).toBeLessThan(5000);
    expect(status.sources[0]).toMatchObject({ sourceId: r.sourceId, state: 'synced', lastGoodSyncAt: r.clock.now });
    expect(r.mock.requestLog.list().length).toBe(asked);
  });

  it('refuses both routes without the launch token', async () => {
    const r = await rig();
    expect((await fetch(`${r.base}/api/v1/sync/status`)).status).toBe(401);
    expect((await fetch(`${r.base}/api/v1/sync/now`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })).status).toBe(401);
  });
});
