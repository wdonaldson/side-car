import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createLoggerFactory } from '@prdash/core';
import { DEFAULT_PORT, LOOPBACK_HOST, TOKEN_PARAM } from '@prdash/shared';
import { buildApp } from '../app.js';
import { connectors, engines, settingKeys } from '../registrations.js';
import { sampleDeps } from '../service-handlers.js';
import { createDevHistory } from '../sections/activity/index.js';
import { createFocusService, createMemoryFocusStateStore, readFocusSettings } from '../sections/focus/index.js';
import { DEV_QUEUE_PRINCIPAL, builtinViewSet, createFixtureQueuePort, createQueue } from '../sections/ranking/index.js';
import { createDevSources } from './dev-sources.js';
import { resolveDataDir } from '../sections/service/data-dir.js';
import { MIGRATIONS } from '../sections/storage/index.js';
import { APP_VERSION } from '../version.js';

// The development and e2e server (plan.md, project structure): the app on fixtures, in one process, with no database and no
// worker. The real pair is `service.ts` and `worker.ts` under PM2, started by `prdash start`; there is no one-process
// foreground build of both yet.
const token = process.env.PRDASH_TOKEN ?? randomBytes(24).toString('base64url');
const port = Number(process.env.PRDASH_PORT ?? DEFAULT_PORT);
const webRoot = fileURLToPath(new URL('../../../web/dist', import.meta.url));

// The development server has no database, so About and Settings show a fixture: the schema this build knows, current,
// with its latest migrations as applied a few days ago. The real service reads them from the database file.
const DAY = 86_400_000;
const database = () => ({
  version: MIGRATIONS.length,
  known: MIGRATIONS.length,
  state: 'current' as const,
  lastOpenedBy: APP_VERSION,
  migrations: MIGRATIONS.slice(-3).reverse().map((m, i) => ({ version: m.version, section: m.section, appliedAt: Date.now() - (i + 1) * DAY, appVersion: APP_VERSION })),
});

// Fictional History for development and the e2e run; the real stores come with the SQLite adapters.
// Sources run for real against the mock platforms (in memory, fake tokens): add a GitHub or Azure DevOps source at the addresses printed below.
const sources = await createDevSources(process.env, port);
// "Show draft PRs" is held in memory here (off at every start); the real service keeps it as the ranking.showDrafts setting.
let showDrafts = false;
const drafts = { get: () => Promise.resolve(showDrafts), set: (_who: unknown, show: boolean) => { showDrafts = show; return Promise.resolve(); } };
// Focus on the same fixture queue and draft switch, with the criteria of the in-memory database and its own local state in memory.
const queuePort = createFixtureQueuePort();
const focus = createFocusService({
  candidates: queuePort,
  showDrafts: drafts.get,
  criteria: sources.criteriaParts.service,
  engine: sources.criteriaParts.engine,
  scopeOf: (prKey) => ({ level: 'repo', key: prKey.replace(/[#!]\d+$/, '') }),
  state: createMemoryFocusStateStore(),
  settings: (who) => readFocusSettings(sources.settings, who),
  now: Date.now,
});
// Sample data (F18 story 8): the real service's composition, over the committed pack, so the e2e run can walk it. It asks the dev
// sources whether one is connected, exactly as the real service asks the database.
const logs = createLoggerFactory({ destination: { write: (line) => void process.stdout.write(line) } });
const sample = sampleDeps({ settingKeys, now: Date.now }, { hasSources: async () => (await sources.service.list()).length > 0, logs });
const app = await buildApp({ token, webRoot, sample, focus: { service: focus, principal: DEV_QUEUE_PRINCIPAL }, queue: { queue: createQueue({ port: queuePort, showDrafts: drafts.get, views: () => Promise.resolve(builtinViewSet()) }), principal: DEV_QUEUE_PRINCIPAL, drafts }, history: await createDevHistory(), sources: { sources: sources.service, exclusions: sources.exclusions }, sync: sources.sync, live: sources.live, directory: sources.directory, criteria: sources.criteria, credentials: sources.credentials, about: { dataDir: resolveDataDir(process.env), sources: connectors.list(), engines: engines.list(), database } });
await app.listen({ host: LOOPBACK_HOST, port });

const url = `http://${LOOPBACK_HOST}:${port}/?${TOKEN_PARAM}=${token}`;
console.log(`PR Review Dash: ${url}`);
console.log(`Mock sources to add: GitHub Enterprise Server ${sources.urls.github} · Azure DevOps ${sources.urls.ado}`);

// The mock base URLs `npm run dev:mock` passes in. Nothing reads them yet; the connectors will.
const mockGithub = process.env.PRDASH_MOCK_GITHUB_URL;
const mockAdo = process.env.PRDASH_MOCK_ADO_URL;
if (mockGithub !== undefined || mockAdo !== undefined) {
  const logs = createLoggerFactory({ destination: { write: (line) => void process.stdout.write(line) } });
  logs.log('prdash:service:dev').info('mock.urls', { github: mockGithub ?? null, ado: mockAdo ?? null, engines: engines.list().map((e) => e.id) });
}

if (process.env.PRDASH_NO_OPEN === undefined && process.env.CI === undefined) {
  const [cmd, args] =
    process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => undefined).unref();
}
