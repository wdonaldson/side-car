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
      expect([item.repliesWaiting, item.newCommits, item.ai.state], item.prKey).toEqual(['unknown', 'unknown', 'not-run']);
      // The risk is `facts.risk`'s: a tier with the rule that gave it, or unknown with the reason, never a guess (F04 T014).
      expect(['high', 'medium', 'low', 'unknown'], item.prKey).toContain(item.risk);
      expect(item.riskFrom.length, item.prKey).toBeGreaterThan(0);
      // What the platform requires comes from the rules the connector read for the branch (F05): this mock repository has none, so none is needed; it is not left "unknown".
      expect(item.approvals.need, item.prKey).toEqual(expect.any(Number));
      expect(item.p75From, item.prKey).toBe('default');
      expect(item.factors.reduce((n, f) => n + f.points, 0), item.prKey).toBe(item.score);
    }
    // The mock's bot account is a bot, with no accountable human by design: "Unowned agent PRs" does not count it, and it is never shown as a person (F04 T014).
    const bots = all.items.filter((i) => i.author.kind === 'bot');
    expect(bots.length).toBeGreaterThan(0);
    expect(all.items.filter((i) => i.author.kind === 'agent' && i.author.directedBy === undefined && i.author.ownerUnknown !== true)).toHaveLength(all.views.find((v) => v.id === 'unowned')?.count ?? -1);
    // Waiting on me is what asks the token's owner, and only that.
    const mine = await r.api.queue({ view: 'mine', limit: '500' });
    expect(mine.total).toBeGreaterThan(0);
    expect(mine.total).toBeLessThan(all.total);
    expect(mine.items.map((i) => i.score)).toEqual([...mine.items.map((i) => i.score)].sort((a, b) => b - a));
    // Nothing from a PR reaches a log.
    expect(r.written.join('\n')).not.toContain(all.items[0]?.title ?? 'no title');
  });

  it('lists the views the criteria in force say: turning one off in the criteria removes it, and resetting brings it back @AC-F17-1.1', async () => {
    const r = await synced();
    const ids = async () => (await r.api.queue({ view: 'all' })).views.map((v) => v.id);
    expect(await ids()).toContain('stale');
    const global = { level: 'global', key: 'global' };
    expect((await r.post('/criteria/disable', { criterionId: 'view.past-p75-wait', scope: global, fromVersion: 0 })).status).toBe(200);
    const after = await ids();
    expect(after).not.toContain('stale');
    expect(after).toContain('all');
    // The view that was turned off is not found, and the client is told so rather than shown an empty list.
    expect((await r.get('/queue?view=stale')).status).toBe(404);
    expect((await r.post('/criteria/reset', { criterionId: 'view.past-p75-wait', scope: global })).status).toBe(200);
    expect(await ids()).toContain('stale');
  });

  it('shows History from the real stores: its empty state, never the fixture', async () => {
    const r = await synced();
    const history = await r.api.history({});
    expect(history).toMatchObject({ entries: [], total: 0, all: 0 });
  });

  it('hides drafts until the switch in Settings is turned on, then lists them and keeps them out of Ready to merge and the fast path @AC-F02-1.5', async () => {
    const r = await synced();
    const hidden = await r.api.queue({ view: 'all', limit: '500' });
    expect(hidden.items.some((i) => i.draft === true)).toBe(false);
    expect(hidden.hiddenDrafts).toBeGreaterThan(0);
    expect(hidden.items.find((i) => i.number === 102)).toBeUndefined();
    expect(await r.api.queueSettings()).toEqual({ showDrafts: false });
    expect((await r.api.queue({ q: 'WIP', limit: '500' })).items.filter((i) => i.draft === true)).toEqual([]);

    expect(await r.api.setQueueSettings({ showDrafts: true })).toEqual({ showDrafts: true });
    expect(await r.api.queueSettings()).toEqual({ showDrafts: true });
    const shown = await r.api.queue({ view: 'all', limit: '500' });
    const drafts = shown.items.filter((i) => i.draft === true);
    expect(drafts.map((i) => i.number)).toContain(102);
    expect(drafts).toHaveLength(hidden.hiddenDrafts);
    expect(shown).toMatchObject({ hiddenDrafts: 0, all: hidden.all + hidden.hiddenDrafts });
    for (const view of ['ready', 'fast'] as const) expect((await r.api.queue({ view, limit: '500' })).items.some((i) => i.draft === true), view).toBe(false);

    // The change is a user action: it is in the Activity log, once, with what it was and what it became.
    const { db } = await openStorage({ dataDir: r.dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => r.clock.now });
    try {
      const rows = db.prepare("select kind, subject, summary from activity_entry where kind = 'settings'").all() as { kind: string; subject: string | null; summary: string }[];
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ subject: 'global' });
      expect(rows[0]?.summary).toContain('ranking.showDrafts');
    } finally {
      db.close();
    }

    // Turned off again, they are gone from the views, the counts and the total.
    await r.api.setQueueSettings({ showDrafts: false });
    expect(await r.api.queue({ view: 'all', limit: '500' })).toMatchObject({ all: hidden.all, hiddenDrafts: hidden.hiddenDrafts });
    expect(r.written.join('\n')).not.toContain('WIP: keyboard');
  });

  it('refuses a value that is not true or false, and says nothing was changed @AC-F02-1.5', async () => {
    const r = await synced();
    expect((await r.post('/queue/settings', { showDrafts: 'yes' })).status).toBe(400);
    expect(await r.api.queueSettings()).toEqual({ showDrafts: false });
  });

  it('puts a draft marked ready for review in the queue at the next sync, with the switch still off @AC-F02-1.5', async () => {
    const r = await synced();
    expect((await r.api.queue({ view: 'all', limit: '500' })).items.find((i) => i.number === 102)).toBeUndefined();
    const pr = (await r.mock.app.inject({ method: 'GET', url: '/repos/contoso/web-app/pulls/102', headers: { authorization: `Bearer ${MOCK_TOKEN}` } })).json() as { node_id: string };
    const query = 'mutation M($pullRequestId: ID!) { markPullRequestReadyForReview(input: {pullRequestId: $pullRequestId}) { pullRequest { id isDraft } } }';
    await r.mock.app.inject({ method: 'POST', url: '/graphql', headers: { authorization: `Bearer ${MOCK_TOKEN}` }, payload: { query, variables: { pullRequestId: pr.node_id } } });
    // Not yet: the queue reads the cache, and the cache is what the last sync saw.
    expect((await r.api.queue({ view: 'all', limit: '500' })).items.find((i) => i.number === 102)).toBeUndefined();
    r.clock.now += 5 * 60_000;
    await r.api.syncNow({ sourceId: r.sourceId });
    await r.settle();
    const row = (await r.api.queue({ view: 'all', limit: '500' })).items.find((i) => i.number === 102);
    expect(row).toBeDefined();
    expect(row?.draft).toBeUndefined();
  });
});
