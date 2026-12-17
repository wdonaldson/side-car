import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REVIEW_ENGINE_CONTRACT_VERSION, type ReviewEngine } from '@prdash/contracts';
import { createLoggerFactory, createRegistry, memoryDestination } from '@prdash/core';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { TOKEN_COOKIE, createApiClient } from '@prdash/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createRegistrations } from '../src/registrations.js';
import { createGithubConnector } from '../src/sections/connectors/index.js';
import { startService, startWorker, type WorkerHandle } from '../src/sections/service/process.js';
import { MIGRATIONS, openStorage } from '../src/sections/storage/index.js';
import { githubPlatform } from '../src/sections/sync/index.js';
import { serviceCompose } from '../src/service-handlers.js';
import { workerCompose } from '../src/worker-handlers.js';

// F02 T020 (AC-F02-1.1): the real service serves the Full queue from the PR cache the worker fills. A source is added through the
// sources routes, the worker syncs the mock, and the queue lists the mock's open PRs for the person the token belongs to, with what
// is not known yet said so. History reads the real stores and is empty. No fixture adapter and no test double for the cache.

const LAUNCH = 'launch-token-0123456789';
const SAT = Date.parse('2026-03-07T15:00:00Z');
const MOCK_TOKEN = 'mock-token-priya';

const dirs: string[] = [];
const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  while (closers.length > 0) await closers.pop()?.();
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

async function rig() {
  const dir = mkdtempSync(join(tmpdir(), 'prdash-real-queue-'));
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
    compose: workerCompose({ engines: createRegistry<ReviewEngine>({ contract: 'review-engine', hostVersion: REVIEW_ENGINE_CONTRACT_VERSION }), settingKeys, connectors, env: { PATH: process.env['PATH'] ?? '' }, now: () => clock.now }),
  });
  closers.push(() => worker.stop({ graceMs: 0 }));
  const service = await startService({
    dataDir: dir, token: LAUNCH, port: 0, webRoot: '/nonexistent-web-root', now: () => clock.now, appVersion: '0.0.1', logs,
    compose: serviceCompose({ settingKeys, connectors, env: { PATH: process.env['PATH'] ?? '' }, home: dir, now: () => clock.now }),
  });
  closers.push(() => service.stop());
  const base = new URL(service.url).origin;
  const headers = { cookie: `${TOKEN_COOKIE}=${LAUNCH}`, 'content-type': 'application/json' };
  const post = async (path: string, body: unknown) => {
    const res = await fetch(`${base}/api/v1${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
    return { status: res.status, text: await res.text() };
  };
  const get = async (path: string) => {
    const res = await fetch(`${base}/api/v1${path}`, { headers });
    return { status: res.status, text: await res.text() };
  };
  const api = createApiClient({ fetch: ((path: string, init?: RequestInit) => fetch(`${base}${path}`, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), cookie: `${TOKEN_COOKIE}=${LAUNCH}` } })) as typeof fetch });
  const settle = async (): Promise<void> => { for (let i = 0; i < 5; i += 1) { await worker.poll(); await worker.idle(); } };
  const sourceId = githubPlatform.sourceId('ghes', githubPlatform.normaliseUrl('ghes', url));
  return { dir, mock, url, tokenFile, written, post, get, api, settle, sourceId, clock };
}

describe('the real service serves the queue from the cache', () => {
  async function synced() {
    const r = await rig();
    await r.post('/credentials', { name: 'Contoso token file', scopeRef: r.sourceId, purpose: 'api', kind: 'file', locator: r.tokenFile });
    await r.post('/sources', { platform: 'github', edition: 'ghes', url: r.url });
    await r.api.syncNow({ sourceId: r.sourceId });
    await r.settle();
    return r;
  }

  it('is empty before the first sync, and lists the mock\'s open PRs after it, with unknowns said and never guessed @AC-F02-1.1', async () => {
    const r = await rig();
    expect((await r.api.queue({ view: 'all' })).all).toBe(0);
    await r.post('/credentials', { name: 'Contoso token file', scopeRef: r.sourceId, purpose: 'api', kind: 'file', locator: r.tokenFile });
    await r.post('/sources', { platform: 'github', edition: 'ghes', url: r.url });
    await r.api.syncNow({ sourceId: r.sourceId });
    await r.settle();
    const all = await r.api.queue({ view: 'all', limit: '500' });
    expect(all.all).toBeGreaterThan(0);
    expect(all.total).toBe(all.all);
    for (const item of all.items) {
      expect(item.url, item.prKey).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[^/]+\/[^/]+\/pull\/\d+$/);
      expect([item.risk, item.repliesWaiting, item.newCommits, item.approvals.need, item.ai.state], item.prKey).toEqual(['unknown', 'unknown', 'unknown', 'unknown', 'not-run']);
      expect(item.p75From, item.prKey).toBe('default');
      expect(item.factors.reduce((n, f) => n + f.points, 0), item.prKey).toBe(item.score);
    }
    // The bot's PR is an agent author with no owner known; "Unowned agent PRs" does not count it.
    const bots = all.items.filter((i) => i.author.kind === 'agent');
    expect(bots.length).toBeGreaterThan(0);
    for (const b of bots) expect(b.author).toMatchObject({ ownerUnknown: true });
    expect(all.views.find((v) => v.id === 'unowned')?.count).toBe(0);
    // Waiting on me is what asks the token's owner, and only that.
    const mine = await r.api.queue({ view: 'mine', limit: '500' });
    expect(mine.total).toBeGreaterThan(0);
    expect(mine.total).toBeLessThan(all.total);
    expect(mine.items.map((i) => i.score)).toEqual([...mine.items.map((i) => i.score)].sort((a, b) => b - a));
    // Nothing from a PR reaches a log.
    expect(r.written.join('\n')).not.toContain(all.items[0]?.title ?? 'no title');
  });

  it('shows History from the real stores: its empty state, never the fixture', async () => {
    const r = await synced();
    const history = await r.api.history({});
    expect(history).toMatchObject({ entries: [], total: 0, all: 0 });
  });
});
