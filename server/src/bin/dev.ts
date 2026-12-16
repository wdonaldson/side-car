import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createLoggerFactory } from '@prdash/core';
import { DEFAULT_PORT, LOOPBACK_HOST, TOKEN_PARAM } from '@prdash/shared';
import { buildApp } from '../app.js';
import { connectors, engines } from '../registrations.js';
import { resolveDataDir } from '../sections/service/data-dir.js';

const token = process.env.PRDASH_TOKEN ?? randomBytes(24).toString('base64url');
const port = Number(process.env.PRDASH_PORT ?? DEFAULT_PORT);
const webRoot = fileURLToPath(new URL('../../../web/dist', import.meta.url));

const app = await buildApp({ token, webRoot, about: { dataDir: resolveDataDir(process.env), sources: connectors.list(), engines: engines.list() } });
await app.listen({ host: LOOPBACK_HOST, port });

const url = `http://${LOOPBACK_HOST}:${port}/?${TOKEN_PARAM}=${token}`;
console.log(`PR Review Dash: ${url}`);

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
