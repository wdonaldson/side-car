import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REVIEW_ENGINE_CONTRACT_VERSION, type Principal, type ReviewEngine, type Ulid } from '@prdash/contracts';
import { Secret, createLoggerFactory, createRegistry, memoryDestination } from '@prdash/core';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { LIVE_PATH, LOOPBACK_HOST, tokenCookieName, TOKEN_PARAM, createApiClient, type LiveMessage } from '@prdash/shared';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createRegistrations } from '../src/registrations.js';
import { createGithubConnector } from '../src/sections/connectors/index.js';
import { isPaused, setPaused } from '../src/sections/service/pause.js';
import { startWorker, type WorkerHandle } from '../src/sections/service/process.js';
import {
  MIGRATIONS, createSqliteEventLog, createSqliteSourceIdentityStore, createSqliteSourceStore, createSqliteSyncStateStore, createUnitOfWork, openStorage, readPrincipalId, registerStorageRepositories, type Db,
} from '../src/sections/storage/index.js';
import { createSourcesService, githubPlatform, liveKeysFor, POLL_KIND, type SourceCredentials } from '../src/sections/sync/index.js';
import { workerCompose } from '../src/worker-handlers.js';

// F01 T018: "Sync now" and the status, over the wire, against a real worker on a real data directory and the mock GitHub. A click
// queues a manual poll that the worker runs past active hours; a second click joins it; the status says what happened; and the
// live channel tells an open browser to read again, inside a second.

const TOKEN = 'launch-token-0123456789';
const GH_TOKEN = 'mock-token-priya';
const SAT_10_ET = Date.parse('2026-03-07T15:00:00Z'); // Saturday: outside the default active hours

const dirs: string[] = [];
const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  while (closers.length > 0) await closers.pop()?.();
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

async function rig(start = SAT_10_ET) {
  const dir = mkdtempSync(join(tmpdir(), 'prdash-sync-now-'));
  dirs.push(dir);
  const clock = { now: start };
  const migrated = await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => clock.now });
  const owner = readPrincipalId(migrated.db) as Ulid;
  migrated.db.close();

  const mock: MockGithub = await createMockGithub({ scenario: JSON.parse(JSON.stringify(loadScenario('default'))), logDestination: memoryDestination() });
  closers.push(() => mock.close());
  const url = await mock.listen(0);

  const { settingKeys } = await createRegistrations({});
  const engines = createRegistry<ReviewEngine>({ contract: 'review-engine', hostVersion: REVIEW_ENGINE_CONTRACT_VERSION });
  const logs = createLoggerFactory({ destination: memoryDestination() });
  const connectors = { list: () => [createGithubConnector({ logs })] };
  const credentials: SourceCredentials = { tokenSource: () => ({ getToken: () => Promise.resolve(new Secret(GH_TOKEN)) }) };
  let db!: Db;
  const compose = workerCompose({ engines, settingKeys, connectors, credentials, now: () => clock.now });
  const worker: WorkerHandle = await startWorker({
    dataDir: dir, appVersion: '0.0.1', now: () => clock.now, logs,
    schedule: () => () => undefined, processes: { alive: (pid) => pid === process.pid, startedAt: () => undefined, killGroup: () => undefined },
    compose: (ctx) => { db = ctx.db; return compose(ctx); },
  });
  closers.push(() => worker.stop({ graceMs: 0 }));
  const principal: Principal = { id: owner, kind: 'local' };

  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: () => clock.now, ulid: () => `U${Math.random().toString(36).slice(2)}` as never, localDay: () => '2026-03-07' });
  const sourceStore = createSqliteSourceStore({ db });
  const sources = createSourcesService({
    stores: { sources: sourceStore, identities: createSqliteSourceIdentityStore({ db }) }, unitOfWork: registry.forSection('sync'), connectors, platforms: [githubPlatform], credentials, ownerId: owner, now: () => clock.now,
  });
  const sourceId = (await sources.add({ platform: 'github', edition: 'ghes', url })).source.id;

  const state = createSqliteSyncStateStore({ db });
  const app: FastifyInstance = await buildApp({
    token: TOKEN, webRoot: '/nonexistent-web-root',
    sync: { stores: { sources: sourceStore, state }, queue: worker.queue, principal, intervalMs: () => Promise.resolve(5 * 60_000), now: () => clock.now, paused: () => isPaused(dir) },
    live: { events: createSqliteEventLog({ db, now: () => clock.now, ulid: () => `E${Math.random().toString(36).slice(2)}` as never }), keysFor: liveKeysFor, pollMs: 20 },
  });
  closers.push(() => app.close());
  const api = createApiClient({
    fetch: (async (path: string, init?: RequestInit) => {
      const res = await app.inject({ method: (init?.method ?? 'GET') as 'GET' | 'POST', url: path, headers: { ...(init?.headers as Record<string, string> | undefined), cookie: `${tokenCookieName(80)}=${TOKEN}` }, ...(typeof init?.body === 'string' ? { payload: init.body } : {}) });
      return new Response(res.body, { status: res.statusCode });
    }) as typeof fetch,
  });
  const settle = async (): Promise<void> => { for (let i = 0; i < 5; i += 1) { await worker.poll(); await worker.idle(); } };
  return { dir, app, api, worker, clock, state, sourceId, mock, db, settle, principal, url };
}

describe('Sync now', () => {
  it('runs a poll at once, past active hours, and the status says when it finished @AC-F01-2.2', async () => {
    const r = await rig();
    expect((await r.api.syncStatus()).sources).toEqual([expect.objectContaining({ sourceId: r.sourceId, state: 'never', lastGoodSyncAt: null })]);

    expect(await r.api.syncNow({ sourceId: r.sourceId })).toEqual({ sources: [{ sourceId: r.sourceId, outcome: 'started' }] });
    await r.settle();

    const [status] = (await r.api.syncStatus()).sources;
    expect(status).toMatchObject({ sourceId: r.sourceId, state: 'synced', lastGoodSyncAt: r.clock.now, staleAgeMs: 0 });
    expect(r.mock.writeLog.list()).toEqual([]);
  });

  it('says why when Pause all stops it, queues nothing, and runs as soon as it is resumed (#652)', async () => {
    const r = await rig();
    setPaused(r.dir, true, r.clock.now);
    await expect(r.api.syncNow({ sourceId: r.sourceId })).rejects.toMatchObject({ status: 409, code: 'paused', message: expect.stringContaining('Pause all') });
    await r.settle();
    expect((await r.api.syncStatus()).sources[0]).toMatchObject({ state: 'never' });
    setPaused(r.dir, false);
    expect(await r.api.syncNow({ sourceId: r.sourceId })).toEqual({ sources: [{ sourceId: r.sourceId, outcome: 'started' }] });
    await r.settle();
    expect((await r.api.syncStatus()).sources[0]).toMatchObject({ state: 'synced' });
  });

  it('with no source named, polls every source; a name that is not one is a 404', async () => {
    const r = await rig();
    expect((await r.api.syncNow()).sources.map((s) => s.sourceId)).toEqual([r.sourceId]);
    await expect(r.api.syncNow({ sourceId: 'gh:nowhere' })).rejects.toMatchObject({ status: 404, code: 'not-found' });
  });

  it('a second click while the first is still queued joins it: one manual job, not two', async () => {
    const r = await rig();
    const first = await r.api.syncNow({ sourceId: r.sourceId });
    const second = await r.api.syncNow({ sourceId: r.sourceId });
    expect(first.sources[0]?.outcome).toBe('started');
    expect(second.sources[0]?.outcome).toBe('joined');
    const manual = (await r.worker.queue.list({ kind: POLL_KIND })).filter((j) => (j.payload as { manual?: boolean }).manual === true);
    expect(manual).toHaveLength(1);
  });

  it('joins a poll that is already running instead of starting another', async () => {
    const r = await rig();
    await r.state.startCycle({ id: 'RUNNING', sourceId: r.sourceId, startedAt: r.clock.now - 1000, finishedAt: null, state: 'running', partialReason: null, resumeAt: null, prsChanged: 0, events: 0, apiCalls: 0, rateRemaining: null, trigger: 'scheduled', correlationId: 'c' });
    expect((await r.api.syncStatus()).sources[0]).toMatchObject({ state: 'syncing' });
    expect((await r.api.syncNow({ sourceId: r.sourceId })).sources[0]?.outcome).toBe('joined');
    expect((await r.worker.queue.list({ kind: POLL_KIND })).filter((j) => (j.payload as { manual?: boolean }).manual === true)).toHaveLength(0);
  });

  it('a source that is out of budget says partial, with when it may try again, and Sync now waits for that too', async () => {
    const r = await rig();
    r.mock.faults.add({ kind: 'primary-rate-limit' });
    await r.api.syncNow({ sourceId: r.sourceId });
    await r.settle();
    const [status] = (await r.api.syncStatus()).sources;
    expect(status).toMatchObject({ state: 'partial', reason: 'rate-limited' });
    expect(status?.resumeAt).toBeGreaterThan(r.clock.now);
  });
});

describe('the network is down', () => {
  const pulls = (r: Awaited<ReturnType<typeof rig>>): number => (r.db.prepare('SELECT COUNT(*) AS n FROM pull_request').get() as { n: number }).n;

  for (const mode of ['reset', 'refused'] as const) {
    it(`keeps the cache, marks the data stale with its age and why, and comes back on the next poll (${mode}) @AC-F01-3.2`, async () => {
      const r = await rig();
      await r.api.syncNow({ sourceId: r.sourceId });
      await r.settle();
      const cached = pulls(r);
      expect(cached).toBeGreaterThan(0);
      const goodAt = r.clock.now;

      r.mock.faults.add(mode === 'reset' ? { kind: 'offline', mode } : { kind: 'offline', mode, forMs: 150 });
      r.clock.now += 20 * 60_000;
      await r.api.syncNow({ sourceId: r.sourceId });
      await r.settle();
      expect((await r.api.syncStatus()).sources[0]).toMatchObject({ state: 'stale', reason: 'platform unreachable', lastGoodSyncAt: goodAt, staleAgeMs: 20 * 60_000 });
      expect(pulls(r)).toBe(cached);

      // The next tick asks again, and a poll that goes through clears the mark.
      r.mock.faults.clear();
      // (A refused connection ends by itself after its few milliseconds: ask on each tick until the platform answers.)
      await expect.poll(async () => {
        await r.api.syncNow({ sourceId: r.sourceId });
        await r.settle();
        return (await r.api.syncStatus()).sources[0]?.state;
      }, { timeout: 10_000 }).toBe('synced');
      expect((await r.api.syncStatus()).sources[0]).toMatchObject({ lastGoodSyncAt: r.clock.now, staleAgeMs: 0 });
      expect(r.mock.writeLog.list()).toEqual([]);
    });
  }

  it('says failed, not stale, when the platform has never been reached @AC-F01-3.2', async () => {
    const r = await rig();
    r.mock.faults.add({ kind: 'offline', mode: 'reset' });
    await r.api.syncNow({ sourceId: r.sourceId });
    await r.settle();
    expect((await r.api.syncStatus()).sources[0]).toMatchObject({ state: 'failed', reason: 'platform unreachable', lastGoodSyncAt: null });
  });
});

describe('the live channel', () => {
  const connect = async (r: Awaited<ReturnType<typeof rig>>, token: string): Promise<{ socket: WebSocket; messages: LiveMessage[] }> => {
    await r.app.listen({ host: LOOPBACK_HOST, port: 0 });
    const { port } = r.app.server.address() as AddressInfo;
    const socket = new WebSocket(`ws://${LOOPBACK_HOST}:${port}${LIVE_PATH}?${TOKEN_PARAM}=${token}`);
    const messages: LiveMessage[] = [];
    socket.addEventListener('message', (e) => messages.push(JSON.parse(String(e.data)) as LiveMessage));
    return { socket, messages };
  };

  it('tells an open browser to read the status and the queue again, inside a second of the cycle ending', async () => {
    const r = await rig();
    const { socket, messages } = await connect(r, TOKEN);
    await expect.poll(() => messages.length).toBeGreaterThan(0);
    expect(messages[0]).toMatchObject({ type: 'hello' });

    await r.api.syncNow({ sourceId: r.sourceId });
    const began = Date.now();
    await r.settle();
    await expect.poll(() => messages.some((m) => m.type === 'invalidate' && m.keys.includes('sync.status')), { timeout: 1000 }).toBe(true);
    expect(Date.now() - began).toBeLessThan(1000);
    const keys = new Set(messages.flatMap((m) => (m.type === 'invalidate' ? m.keys : [])));
    expect(keys).toEqual(new Set(['sync.status', 'pull-requests']));
    socket.close();
  });

  it('does not open for a client without the launch token, or from another origin', async () => {
    const r = await rig();
    const upgrade = { connection: 'upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' };
    expect((await r.app.inject({ method: 'GET', url: LIVE_PATH, headers: upgrade })).statusCode).toBe(401);
    expect((await r.app.inject({ method: 'GET', url: LIVE_PATH, headers: { ...upgrade, cookie: `${tokenCookieName(80)}=${TOKEN}`, origin: 'http://evil.example.test' } })).statusCode).toBe(403);
  });
});
