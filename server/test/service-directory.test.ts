import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REVIEW_ENGINE_CONTRACT_VERSION, type ReviewEngine, type Ulid } from '@prdash/contracts';
import { Secret, createLoggerFactory, createRegistry, memoryDestination } from '@prdash/core';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { LIVE_KEY_DIRECTORY, LIVE_PATH, LOOPBACK_HOST, tokenCookieName, TOKEN_PARAM, createApiClient, type LiveMessage } from '@prdash/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createRegistrations } from '../src/registrations.js';
import { createGithubConnector } from '../src/sections/connectors/index.js';
import { startService, startWorker, type ServiceHandle, type WorkerHandle } from '../src/sections/service/process.js';
import { MIGRATIONS, createSqliteSourceIdentityStore, createSqliteSourceStore, createUnitOfWork, openStorage, readPrincipalId, registerStorageRepositories } from '../src/sections/storage/index.js';
import { createSourcesService, githubPlatform, type SourceCredentials } from '../src/sections/sync/index.js';
import { serviceCompose } from '../src/service-handlers.js';
import { workerCompose } from '../src/worker-handlers.js';

// F01 T048: the directory through the running service. The real service (`startService`) and a real worker share a real data
// directory; a mock GitHub stands in for the platform. The worker's `directory.refresh` job builds the accounts from what sync
// recorded, and the service serves them at `/api/v1/directory`. The service holds no credential: only the worker's token source
// reaches the platform, and no secret is in a reply.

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
  it('mounts no directory route', async () => {
    const dir = tmp();
    const { base } = await service(dir, { now: SAT });
    const cookie = { cookie: `${tokenCookieName(Number(new URL(base).port))}=${TOKEN}` };
    expect((await fetch(`${base}/api/health`, { headers: cookie })).status).toBe(200);
    expect((await fetch(`${base}/api/v1/directory`, { headers: cookie })).status).toBe(404);
  });
});

describe('the running service, with a worker on the same data directory', () => {
  async function rig(opts: { scopes?: string[]; second?: boolean; email?: string } = {}) {
    const dir = tmp();
    const clock = { now: SAT };
    const migrated = await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => clock.now });
    const owner = readPrincipalId(migrated.db) as Ulid;
    migrated.db.close();

    const scenario = JSON.parse(JSON.stringify(loadScenario('default'))) as { tokens: { login: string; scopes: string[] }[]; users: { login: string; email?: string }[] };
    if (opts.scopes !== undefined) for (const t of scenario.tokens) t.scopes = opts.scopes;
    if (opts.email !== undefined) {
      // Priya's token may read her address, which both hosts report as verified.
      for (const t of scenario.tokens) t.scopes = [...t.scopes, 'user:email'];
      for (const u of scenario.users) if (u.login === 'priya-raman') u.email = opts.email;
    }
    const mock: MockGithub = await createMockGithub({ scenario: scenario as never, logDestination: memoryDestination() });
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
    if (opts.second === true) {
      const other: MockGithub = await createMockGithub({ scenario: scenario as never, logDestination: memoryDestination() });
      closers.push(() => other.close());
      await sources.add({ platform: 'github', edition: 'ghes', url: await other.listen(0) });
    }
    const svc = await service(dir, clock);
    // The refresh job recurs every minute: let a minute and a half pass, then let the worker run what is due.
    const settle = async (): Promise<void> => {
      clock.now += 90_000;
      for (let i = 0; i < 5; i += 1) { await worker.poll(); await worker.idle(); }
    };
    return { ...svc, worker, mock, clock, sourceId, settle, owner, dir };
  }

  it('serves the directory after the worker has built it: the credential\'s account on the source, and who I am @AC-F01-6.1', async () => {
    const r = await rig();
    // Nothing is built until the worker's refresh job has run.
    expect((await r.api.directory()).accounts).toEqual([]);
    await r.settle();
    const view = await r.api.directory();
    expect(view.sources).toEqual([expect.objectContaining({ id: r.sourceId, groupsReadable: true, degraded: [] })]);
    expect(view.accounts).toEqual([expect.objectContaining({ sourceId: r.sourceId, login: 'priya-raman', kind: 'person', isMe: true, personId: null })]);
    expect(r.mock.writeLog.list()).toEqual([]);
  });

  it('says what degrades when the token cannot read groups, and links nothing by itself for one account @AC-F01-6.3', async () => {
    const r = await rig({ scopes: ['repo'] });
    await r.settle();
    const view = await r.api.directory();
    expect(view.sources[0]).toMatchObject({ id: r.sourceId, groupsReadable: false });
    expect(view.sources[0]?.degraded.map((d) => d.feature)).toEqual(['team-review-requests', 'codeowners-teams', 'load-by-team']);
    expect(view.people).toEqual([]);
  });

  it('lets me link and unlink two accounts through the service, and keeps the unlink after the worker runs again @AC-F01-6.2', async () => {
    const r = await rig({ second: true });
    await r.settle();
    const [a, b] = (await r.api.directory()).accounts;
    expect((await r.api.directory()).accounts).toHaveLength(2);
    const key = (x: typeof a) => ({ sourceId: x?.sourceId as string, platformUserId: x?.platformUserId as string });
    const linked = await r.api.linkAccounts({ a: key(a), b: key(b) });
    expect(linked.people).toHaveLength(1);
    expect((await r.api.unlinkAccount(key(a))).people).toEqual([]);
    await r.settle();
    expect((await r.api.directory()).people).toEqual([]);
  });

  it('links two accounts that share a verified email without being asked, in the worker @AC-F01-6.2', async () => {
    const r = await rig({ second: true, email: 'priya.raman@contoso.example' });
    await r.settle();
    const view = await r.api.directory();
    expect(view.accounts).toHaveLength(2);
    expect(view.people).toHaveLength(1);
    expect(view.people[0]?.accounts).toHaveLength(2);
    expect(view.accounts.every((a) => a.isMe && a.emailVerified === true && a.personId === view.people[0]?.id)).toBe(true);
  });

  it('tells an open browser to read the directory again when the worker changes it, and not when nothing changed @AC-F01-6.1', async () => {
    const r = await rig();
    const port = new URL(r.base).port;
    const socket = new WebSocket(`ws://${LOOPBACK_HOST}:${port}${LIVE_PATH}?${TOKEN_PARAM}=${TOKEN}`);
    const messages: LiveMessage[] = [];
    socket.addEventListener('message', (e) => messages.push(JSON.parse(String(e.data)) as LiveMessage));
    await expect.poll(() => messages.some((m) => m.type === 'hello')).toBe(true);
    const asked = (): number => messages.filter((m) => m.type === 'invalidate' && m.keys.includes(LIVE_KEY_DIRECTORY)).length;
    await r.settle();
    await expect.poll(asked, { timeout: 2000 }).toBe(1);
    // The job runs again with nothing new: the browser is told nothing.
    await r.settle();
    await r.settle();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(asked()).toBe(1);
    socket.close();
  });

  it('serves the directory only with the launch token, and holds no secret in a reply @AC-F01-6.1', async () => {
    const r = await rig();
    await r.settle();
    expect((await fetch(`${r.base}/api/v1/directory`)).status).toBe(401);
    expect((await fetch(`${r.base}/api/v1/directory/link`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })).status).toBe(401);
    expect(JSON.stringify(await r.api.directory())).not.toContain('mock-token');
  });
});
