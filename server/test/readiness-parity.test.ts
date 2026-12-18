import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REVIEW_ENGINE_CONTRACT_VERSION, type ReviewEngine } from '@prdash/contracts';
import { createLoggerFactory, createRegistry, memoryDestination } from '@prdash/core';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { tokenCookieName, createApiClient, type QueueItem } from '@prdash/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createRegistrations } from '../src/registrations.js';
import { createAdoConnector, createGithubConnector } from '../src/sections/connectors/index.js';
import { startService, startWorker, type WorkerHandle } from '../src/sections/service/process.js';
import { MIGRATIONS, openStorage } from '../src/sections/storage/index.js';
import { adoPlatform, githubPlatform } from '../src/sections/sync/index.js';
import { serviceCompose } from '../src/service-handlers.js';
import { workerCompose } from '../src/worker-handlers.js';

// F05 T019 (@AC-F05-1.1; SC-001, SC-002): every PR of the readiness scenario, on both mocks, through the real connectors, the real PR cache and
// the real queue. The checklist's verdict is what the scenario's expected file says the platform stands for, and what GitHub's own merge state
// says (never "ready" when GitHub says anything but clean); the row, the facts-backed "Ready to merge" view and the lines agree; and every unknown
// line says why. Fictional names throughout.

const LAUNCH = 'launch-token-0123456789';
const NOW = Date.parse('2026-03-01T13:00:00Z');
const GH_TOKEN = 'mock-token-priya';
const ADO_TOKEN = 'mock-ado-pat-tomas';
const CLEAN = new Set(['CLEAN', 'UNSTABLE', 'HAS_HOOKS']);

type Expected = { github: Record<string, { reviewDecision: string | null; mergeStateStatus: string; section: string }>; ado: Record<string, { section: string; repo: string }> };

const dirs: string[] = [];
const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  while (closers.length > 0) await closers.pop()?.();
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

async function rig() {
  const dir = mkdtempSync(join(tmpdir(), 'prdash-readiness-parity-'));
  dirs.push(dir);
  const clock = { now: NOW };
  (await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => clock.now })).db.close();

  const scenario = () => JSON.parse(JSON.stringify(loadScenario('readiness')));
  const github: MockGithub = await createMockGithub({ scenario: scenario(), logDestination: memoryDestination() });
  closers.push(() => github.close());
  const ghUrl = await github.listen(0);
  const ado: MockAdo = await createMockAdo({ scenario: scenario(), flavor: 'services', logDestination: memoryDestination() });
  closers.push(() => ado.close());
  const adoUrl = `${await ado.listen(0)}/contoso`;
  const file = (name: string, token: string): string => {
    const path = join(dir, name);
    writeFileSync(path, `${token}\n`, { mode: 0o600 });
    return path;
  };

  const written: string[] = [];
  const { settingKeys } = await createRegistrations({});
  const logs = createLoggerFactory({ destination: { write: (line: string) => void written.push(line) }, level: 'debug' });
  const connectors = { list: () => [createGithubConnector({ logs }), createAdoConnector({ logs })] };
  const worker: WorkerHandle = await startWorker({
    dataDir: dir, appVersion: '0.0.1', now: () => clock.now, logs,
    schedule: () => () => undefined, processes: { alive: (pid) => pid === process.pid, startedAt: () => undefined, killGroup: () => undefined },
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
    expect(res.status, path).toBeLessThan(300);
  };
  const api = createApiClient({ fetch: ((path: string, init?: RequestInit) => fetch(`${base}${path}`, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), cookie: `${tokenCookieName(Number(new URL(base).port))}=${LAUNCH}` } })) as typeof fetch });
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 5; i += 1) {
      await worker.poll();
      await worker.idle();
    }
  };
  const ghId = githubPlatform.sourceId('ghes', githubPlatform.normaliseUrl('ghes', ghUrl));
  const adoId = adoPlatform.sourceId('ado-services', adoPlatform.normaliseUrl('ado-services', adoUrl));
  await post('/credentials', { name: 'Contoso GitHub token file', scopeRef: ghId, purpose: 'api', kind: 'file', locator: file('gh.token', GH_TOKEN) });
  await post('/sources', { platform: 'github', edition: 'ghes', url: ghUrl });
  await post('/credentials', { name: 'Contoso DevOps token file', scopeRef: adoId, purpose: 'api', kind: 'file', locator: file('ado.token', ADO_TOKEN) });
  await post('/sources', { platform: 'ado', edition: 'ado-services', url: adoUrl });
  await api.syncNow({ sourceId: ghId });
  await api.syncNow({ sourceId: adoId });
  await settle();
  await api.setQueueSettings({ showDrafts: true });
  return { api, github, ado, written };
}

const GRAPH = `query M($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { mergeStateStatus } } }`;

/** `contoso/rd-classic#1` for a GitHub PR, `3001` for an Azure DevOps one: the keys of the expected file. */
const expectedKey = (item: QueueItem): { platform: 'github' | 'ado'; key: string } =>
  item.source === 'github' ? { platform: 'github', key: /(contoso\/[^#/]+)#(\d+)$/.exec(item.prKey)?.slice(1).join('#') ?? item.prKey } : { platform: 'ado', key: String(item.number) };

describe('the readiness scenario, end to end (plan P3, SC-001)', () => {
  it('every PR of both mocks has the verdict the scenario says it stands for, and the one GitHub itself gives', async () => {
    const r = await rig();
    const expected = (await import('../../mocks/scenarios/readiness.expected.json', { with: { type: 'json' } })).default as unknown as Expected;
    const all = await r.api.queue({ view: 'all', limit: '500' });
    const seen = new Set<string>();
    for (const item of all.items) {
      const { platform, key } = expectedKey(item);
      const want = platform === 'github' ? expected.github[key] : expected.ado[key];
      if (want === undefined) continue; // a PR of another scenario repo is not part of this table
      seen.add(`${platform}:${key}`);
      expect(item.readiness?.state, `${platform} ${key} ${JSON.stringify(item.readiness?.lines.map((l) => [l.id, l.state, l.cause]))}`).toBe(want.section);
      if (platform === 'github') {
        const [repoPath = '', number = ''] = key.split('#');
        const [owner, name] = repoPath.split('/');
        const res = await r.github.app.inject({ method: 'POST', url: '/graphql', headers: { authorization: `Bearer ${GH_TOKEN}` }, payload: { query: GRAPH, variables: { owner, name, number: Number(number) } } });
        const status = (res.json() as { data: { repository: { pullRequest: { mergeStateStatus: string } } } }).data.repository.pullRequest.mergeStateStatus;
        expect(status, key).toBe((want as { mergeStateStatus: string }).mergeStateStatus);
        // GitHub says clean exactly when the checklist says ready; it is never ready when GitHub says it cannot merge. The one allowed gap goes the
        // safe way: GitHub says clean but the app could not see every check (more than it reads), so it says "not known", never ready.
        const cutRead = want.section === 'unknown' && CLEAN.has(status);
        expect(item.readiness?.state === 'ready', `${key} ${status}`).toBe(CLEAN.has(status) && !cutRead);
      }
    }
    // Every PR the table names was read: none was dropped on the way through the connector, the cache or the queue.
    const wanted = [...Object.keys(expected.github).map((k) => `github:${k}`), ...Object.keys(expected.ado).map((k) => `ado:${k}`)];
    expect(wanted.filter((k) => !seen.has(k))).toEqual([]);
  }, 120_000);

  it('the row, the lines and the "Ready to merge" view say the same thing, and every unknown line says why (SC-002)', async () => {
    const r = await rig();
    const all = await r.api.queue({ view: 'all', limit: '500' });
    const fromScenario = all.items.filter((i) => i.readiness !== undefined);
    expect(fromScenario.length).toBeGreaterThan(30);
    for (const item of fromScenario) {
      const readiness = item.readiness;
      if (readiness === undefined) continue;
      const line = (id: string) => readiness.lines.find((l) => l.id === id);
      const at = `${item.source} ${item.prKey}`;
      const checks = line('checks');
      const conflicts = line('conflicts');
      const approvals = line('approvals');
      if (checks?.state === 'not-met') expect(item.checks, at).toBe('fail');
      if (checks?.state === 'waiting') expect(item.checks, at).toBe('running');
      if (checks?.state === 'unknown') expect(item.checks, at).toBe('unknown');
      if (checks?.state === 'met') expect(['pass', 'none'], at).toContain(item.checks);
      expect(item.conflict, at).toBe(conflicts?.state === 'met' ? false : conflicts?.state === 'not-met' ? true : 'unknown');
      if (approvals?.counts !== undefined) expect(item.approvals, at).toEqual({ have: approvals.counts.have, need: approvals.counts.need });
      expect(item.openThreads, at).toBe(line('threads')?.open ?? 0);
      for (const l of readiness.lines) if (l.state === 'unknown') expect(l.cause, `${at} ${l.id}`).toBeDefined();
      // The verdict follows the lines: a gating line that is not met or waiting means not ready; ready means every gating line is met.
      const gating = readiness.lines.filter((l) => l.gates);
      if (readiness.state === 'ready') expect(gating.every((l) => l.state === 'met'), at).toBe(true);
      if (readiness.state === 'not-ready') expect(gating.some((l) => l.state === 'not-met' || l.state === 'waiting') || item.draft === true, at).toBe(true);
      expect(readiness.blockers.every((id) => gating.some((l) => l.id === id && (l.state === 'not-met' || l.state === 'waiting'))), at).toBe(true);
    }
    const ready = await r.api.queue({ view: 'ready', limit: '500' });
    const expectedReady = fromScenario.filter((i) => i.readiness?.state === 'ready' && i.draft !== true).map((i) => i.prKey).sort();
    expect(ready.items.filter((i) => i.readiness !== undefined).map((i) => i.prKey).sort()).toEqual(expectedReady);
    expect(expectedReady.length).toBeGreaterThan(3);
  }, 120_000);
});
