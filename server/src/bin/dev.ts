import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createLoggerFactory } from '@prdash/core';
import { DEFAULT_PORT, LOOPBACK_HOST, TOKEN_PARAM } from '@prdash/shared';
import { buildApp, type AppOptions } from '../app.js';
import { engines } from '../registrations.js';
import { createDevContext } from './dev-parts/context.js';
import { DEV_PARTS } from './dev-parts/index.js';
import { createDevSources } from './dev-sources.js';

// The development and e2e server (plan.md, project structure): the app on fixtures, in one process, with no database and no
// worker. The real pair is `service.ts` and `worker.ts` under PM2, started by `prdash start`; there is no one-process
// foreground build of both yet. Each section's part of it is its own file in `dev-parts/` (ADR-0025), listed by a generated index:
// this file composes none of them by hand, so a PR that adds a section's fixture does not touch it.
const token = process.env.PRDASH_TOKEN ?? randomBytes(24).toString('base64url');
const port = Number(process.env.PRDASH_PORT ?? DEFAULT_PORT);
const webRoot = fileURLToPath(new URL('../../../web/dist', import.meta.url));

// Sources run for real against the mock platforms (in memory, fake tokens): add a GitHub or Azure DevOps source at the addresses printed below.
const sources = await createDevSources(process.env, port);
const ctx = createDevContext({ env: process.env, port, token, sources });
const parts: Partial<AppOptions> = Object.assign({}, ...(await Promise.all(DEV_PARTS.map((part) => part(ctx)))));
const app = await buildApp({ token, webRoot, ...parts });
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
