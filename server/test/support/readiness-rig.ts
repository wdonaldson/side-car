import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REVIEW_ENGINE_CONTRACT_VERSION, type ReviewEngine } from '@prdash/contracts';
import { createLoggerFactory, createRegistry, memoryDestination } from '@prdash/core';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { tokenCookieName, createApiClient } from '@prdash/shared';
import { expect } from 'vitest';
import { createRegistrations } from '../../src/registrations.js';
import { createAdoConnector, createGithubConnector } from '../../src/sections/connectors/index.js';
import { startService, startWorker, type WorkerHandle } from '../../src/sections/service/process.js';
import { MIGRATIONS, openStorage } from '../../src/sections/storage/index.js';
import { adoPlatform, githubPlatform } from '../../src/sections/sync/index.js';
import { serviceCompose } from '../../src/service-handlers.js';
import { workerCompose } from '../../src/worker-handlers.js';

// The real service and the real worker syncing BOTH mocks with the readiness scenario, for the suites that read the queue through the API (F05 T014, T019):
// the real connectors, the real PR cache and the real queue, and each mock's own request and write logs to look at afterwards. Fictional names; the
// tokens are the mocks' own, read from files.

const LAUNCH = 'launch-token-0123456789';
const NOW = Date.parse('2026-03-01T13:00:00Z');
const GH_TOKEN = 'mock-token-priya';
const ADO_TOKEN = 'mock-ado-pat-tomas';

const dirs: string[] = [];
const closers: (() => Promise<unknown>)[] = [];

/** Stops the mocks, the worker and the service, and removes the data folder. Call it from `afterEach`. */
export async function closeRigs(): Promise<void> {
  while (closers.length > 0) await closers.pop()?.();
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
}

export async function readinessRig() {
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

