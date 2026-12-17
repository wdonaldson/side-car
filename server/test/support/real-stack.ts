import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REVIEW_ENGINE_CONTRACT_VERSION, type ReviewEngine } from '@prdash/contracts';
import { createLoggerFactory, createRegistry, memoryDestination } from '@prdash/core';
import { createMockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { TOKEN_COOKIE, createApiClient } from '@prdash/shared';
import { createRegistrations } from '../../src/registrations.js';
import type { Engine } from '../../src/sections/criteria/index.js';
import { createGithubConnector } from '../../src/sections/connectors/index.js';
import { startService, startWorker } from '../../src/sections/service/process.js';
import { MIGRATIONS, openStorage } from '../../src/sections/storage/index.js';
import { githubPlatform } from '../../src/sections/sync/index.js';
import { serviceCompose } from '../../src/service-handlers.js';
import { workerCompose } from '../../src/worker-handlers.js';

// The real service and the real worker on one data folder, with the mock GitHub as the platform and no fixture adapter: the stack
// the queue's end-to-end proof runs against (F02 T020). A token file is set up and a source added through the app's own routes, then
// the worker syncs. Run as a script (`tsx server/test/support/real-stack.ts`) it prints one JSON line, `{"url": ...}` with the launch
// token, once the first sync has settled, and stops on SIGTERM. Everything is fictional and the token is the mock's own, read from
// a file, never typed.

export const MOCK_TOKEN = 'mock-token-priya';

export interface RealStack {
  /** The criteria engine the service composed (fact providers included): what T015's views will read. */
  engine: Engine;
  /** The queue read through the API, for a test that needs a PR's key. */
  api: ReturnType<typeof createApiClient>;
  /** Replaces the source's credential in the running service, through the app's own routes: the old reference is removed and a new one points at a file holding `token`. */
  replaceCredential(token: string): Promise<void>;
  /** The service's address with the launch token, as `prdash open` would open it. */
  url: string;
  stop(): Promise<void>;
}

export async function startRealStack(opts: { launchToken: string; now?: number; scenario?: string }): Promise<RealStack> {
  const now = opts.now ?? Date.parse('2026-03-07T15:00:00Z');
  const dir = mkdtempSync(join(tmpdir(), 'prdash-real-stack-'));
  const closers: (() => Promise<unknown>)[] = [];
  try {
    const migrated = await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => now });
    migrated.db.close();
    const mock = await createMockGithub({ scenario: JSON.parse(JSON.stringify(loadScenario(opts.scenario ?? 'default'))), logDestination: memoryDestination() });
    closers.push(() => mock.close());
    const mockUrl = await mock.listen(0);
    const tokenFile = join(dir, 'contoso.token');
    writeFileSync(tokenFile, `${MOCK_TOKEN}\n`, { mode: 0o600 });

    const { settingKeys } = await createRegistrations({});
    const logs = createLoggerFactory({ destination: { write: () => undefined }, level: 'debug' });
    const connectors = { list: () => [createGithubConnector({ logs })] };
    const processes = { alive: (pid: number) => pid === process.pid, startedAt: () => undefined, killGroup: () => undefined };
    const worker = await startWorker({
      dataDir: dir, appVersion: '0.0.1', now: () => now, logs, schedule: () => () => undefined, processes,
      compose: workerCompose({ engines: createRegistry<ReviewEngine>({ contract: 'review-engine', hostVersion: REVIEW_ENGINE_CONTRACT_VERSION }), settingKeys, connectors, env: { PATH: process.env['PATH'] ?? '' }, now: () => now }),
    });
    closers.push(() => worker.stop({ graceMs: 0 }));
    let engine: Engine | undefined;
    const compose = serviceCompose({ settingKeys, connectors, env: { PATH: process.env['PATH'] ?? '' }, home: dir, now: () => now });
    const service = await startService({
      dataDir: dir, token: opts.launchToken, port: 0, webRoot: fileURLToPath(new URL('../../../web/dist', import.meta.url)), now: () => now, appVersion: '0.0.1', logs,
      compose: (ctx) => {
        const parts = compose(ctx);
        engine = parts.engine;
        return parts;
      },
    });
    closers.push(() => service.stop());

    const base = new URL(service.url).origin;
    const cookie = `${TOKEN_COOKIE}=${opts.launchToken}`;
    const post = (path: string, body: unknown) => fetch(`${base}/api/v1${path}`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const sourceId = githubPlatform.sourceId('ghes', githubPlatform.normaliseUrl('ghes', mockUrl));
    if ((await post('/credentials', { name: 'Contoso token file', scopeRef: sourceId, purpose: 'api', kind: 'file', locator: tokenFile })).status !== 200) throw new Error('the credential was refused');
    if ((await post('/sources', { platform: 'github', edition: 'ghes', url: mockUrl })).status !== 200) throw new Error('the source was refused');
    const api = createApiClient({ fetch: ((path: string, init?: RequestInit) => fetch(`${base}${path}`, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), cookie } })) as typeof fetch });
    await api.syncNow({ sourceId });
    for (let i = 0; i < 5; i += 1) {
      await worker.poll();
      await worker.idle();
    }
    if (engine === undefined) throw new Error('the service composed no criteria engine');
    let serial = 0;
    const replaceCredential = async (token: string): Promise<void> => {
      const listed = (await (await fetch(`${base}/api/v1/credentials`, { headers: { cookie } })).json()) as { credentials: { id: string }[] };
      for (const c of listed.credentials) if ((await post('/credentials/remove', { id: c.id })).status !== 200) throw new Error('the credential was not removed');
      serial += 1;
      const file = join(dir, `replacement-${String(serial)}.token`);
      writeFileSync(file, `${token}\n`, { mode: 0o600 });
      if ((await post('/credentials', { name: `Replacement ${String(serial)}`, scopeRef: sourceId, purpose: 'api', kind: 'file', locator: file })).status !== 200) throw new Error('the replacement credential was refused');
    };
    return {
      engine,
      api,
      replaceCredential,
      url: service.url,
      async stop() {
        while (closers.length > 0) await closers.pop()?.();
        rmSync(dir, { recursive: true, force: true });
      },
    };
  } catch (e) {
    while (closers.length > 0) await closers.pop()?.();
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  const stack = await startRealStack({ launchToken: process.env['PRDASH_TOKEN'] ?? 'e2e-real-queue-launch-token' });
  process.stdout.write(`${JSON.stringify({ url: stack.url })}\n`);
  const stop = () => void stack.stop().then(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
