import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REVIEW_ENGINE_CONTRACT_VERSION, type ReviewEngine } from '@prdash/contracts';
import { createLoggerFactory, createRegistry, memoryDestination } from '@prdash/core';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { TOKEN_COOKIE, createApiClient } from '@prdash/shared';
import { expect, test } from '@playwright/test';
import { createRegistrations } from '../../server/src/registrations.js';
import { createGithubConnector } from '../../server/src/sections/connectors/index.js';
import { startService, startWorker, type ServiceHandle, type WorkerHandle } from '../../server/src/sections/service/process.js';
import { MIGRATIONS, openStorage } from '../../server/src/sections/storage/index.js';
import { githubPlatform } from '../../server/src/sections/sync/index.js';
import { serviceCompose } from '../../server/src/service-handlers.js';
import { workerCompose } from '../../server/src/worker-handlers.js';
import { shot } from '../support/shots.js';

// @AC-F02-1.1 on real data (F02 T020 to T022): the real service and the real worker on one data folder, the mock GitHub as the
// platform, no fixture adapter. A token file is set up and a source added through the app's own routes, the worker syncs, and the
// Full queue lists the mock's open PRs, with what the app does not know yet said as "unknown". History is its empty state.
// Everything is fictional; the token is the mock's own and is read from a file, never typed.
test.use({ reducedMotion: 'reduce' });

const LAUNCH = 'e2e-real-queue-launch-token';
const MOCK_TOKEN = 'mock-token-priya';
const NOW = Date.parse('2026-03-07T15:00:00Z');
const webRoot = fileURLToPath(new URL('../../web/dist', import.meta.url));

let dir: string;
let mock: MockGithub;
let worker: WorkerHandle;
let service: ServiceHandle;
const closers: (() => Promise<unknown>)[] = [];

test.beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'prdash-e2e-queue-'));
  const migrated = await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => NOW });
  migrated.db.close();
  mock = await createMockGithub({ scenario: JSON.parse(JSON.stringify(loadScenario('default'))), logDestination: memoryDestination() });
  closers.push(() => mock.close());
  const url = await mock.listen(0);
  const tokenFile = join(dir, 'contoso.token');
  writeFileSync(tokenFile, `${MOCK_TOKEN}\n`, { mode: 0o600 });

  const { settingKeys } = await createRegistrations({});
  const logs = createLoggerFactory({ destination: { write: () => undefined }, level: 'debug' });
  const connectors = { list: () => [createGithubConnector({ logs })] };
  const processes = { alive: (pid: number) => pid === process.pid, startedAt: () => undefined, killGroup: () => undefined };
  worker = await startWorker({
    dataDir: dir, appVersion: '0.0.1', now: () => NOW, logs, schedule: () => () => undefined, processes,
    compose: workerCompose({ engines: createRegistry<ReviewEngine>({ contract: 'review-engine', hostVersion: REVIEW_ENGINE_CONTRACT_VERSION }), settingKeys, connectors, env: { PATH: process.env['PATH'] ?? '' }, now: () => NOW }),
  });
  closers.push(() => worker.stop({ graceMs: 0 }));
  service = await startService({
    dataDir: dir, token: LAUNCH, port: 0, webRoot, now: () => NOW, appVersion: '0.0.1', logs,
    compose: serviceCompose({ settingKeys, connectors, env: { PATH: process.env['PATH'] ?? '' }, home: dir, now: () => NOW }),
  });
  closers.push(() => service.stop());

  // The app's own routes: a credential by file reference, a source, then Sync now; the worker does the polling.
  const base = new URL(service.url).origin;
  const headers = { cookie: `${TOKEN_COOKIE}=${LAUNCH}`, 'content-type': 'application/json' };
  const post = (path: string, body: unknown) => fetch(`${base}/api/v1${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
  const sourceId = githubPlatform.sourceId('ghes', githubPlatform.normaliseUrl('ghes', url));
  expect((await post('/credentials', { name: 'Contoso token file', scopeRef: sourceId, purpose: 'api', kind: 'file', locator: tokenFile })).status).toBe(200);
  expect((await post('/sources', { platform: 'github', edition: 'ghes', url })).status).toBe(200);
  const api = createApiClient({ fetch: ((path: string, init?: RequestInit) => fetch(`${base}${path}`, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), cookie: `${TOKEN_COOKIE}=${LAUNCH}` } })) as typeof fetch });
  await api.syncNow({ sourceId });
  for (let i = 0; i < 5; i += 1) {
    await worker.poll();
    await worker.idle();
  }
});

test.afterEach(async () => {
  while (closers.length > 0) await closers.pop()?.();
  rmSync(dir, { recursive: true, force: true });
});

test.describe('Full queue on real data', () => {
  test('@AC-F02-1.1 shows the PRs a real source synced, best score first, with unknowns said and never guessed', async ({ page }, testInfo) => {
    await page.goto(`${service.url}#tab=queue`);
    await expect(page.getByRole('heading', { level: 1, name: 'Full queue' })).toBeVisible();
    const cards = page.getByRole('listbox', { name: 'Pull requests' }).getByRole('option');
    await expect(cards.first()).toBeVisible();
    await expect(page.locator('.queue-view-name strong')).toHaveText('Waiting on me');
    const scores = (await cards.locator('.queue-card__score strong').allTextContents()).map(Number);
    expect(scores.length).toBeGreaterThan(0);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    await expect(page.getByTestId('queue-count')).toHaveText(`${scores.length} ${scores.length === 1 ? 'PR' : 'PRs'}`);
    // What the app does not know yet is "unknown": the risk tier, replies and new commits. None is shown as low, zero or green.
    await expect(cards.first().getByText('Risk unknown')).toBeVisible();
    // Beside other panes (a tablet) a card leaves its label row to the details, by design: the replies are checked there.
    const width = page.viewportSize()?.width ?? 0;
    if (width < 768 || width >= 1280) await expect(cards.first().getByText('Replies unknown')).toBeVisible();
    await expect(cards.first().getByText('/unknown approvals')).toBeVisible();
    await expect(cards.first().getByText(/Low risk/)).toHaveCount(0);
    await shot(page, testInfo, 'AC-F02-1.1', 'real-queue-waiting-on-me', { fullPage: true });
    // The views that need a fact it does not have say why they leave PRs out.
    const views = await page.evaluate(async () => ((await (await fetch('/api/v1/queue?view=all')).json()) as { views: { id: string; hint: string }[] }).views);
    expect(views.find((v) => v.id === 'fast')?.hint).toContain('not judged');
  });

  test('@AC-F02-1.1 History reads the real stores and shows its empty state, not the fixture', async ({ page }) => {
    await page.goto(`${service.url}#tab=history`);
    await expect(page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible();
    const history = await page.evaluate(async () => (await (await fetch('/api/v1/history')).json()) as { total: number; all: number });
    expect([history.total, history.all]).toEqual([0, 0]);
  });
});
