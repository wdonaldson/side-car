import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DEFAULT_PORT, LOOPBACK_HOST, TOKEN_PARAM } from '@prdash/shared';
import { buildApp } from '../app.js';

const token = process.env.PRDASH_TOKEN ?? randomBytes(24).toString('base64url');
const port = Number(process.env.PRDASH_PORT ?? DEFAULT_PORT);
const webRoot = fileURLToPath(new URL('../../../web/dist', import.meta.url));

const app = await buildApp({ token, webRoot });
await app.listen({ host: LOOPBACK_HOST, port });

const url = `http://${LOOPBACK_HOST}:${port}/?${TOKEN_PARAM}=${token}`;
console.log(`PR Review Dash: ${url}`);

if (process.env.PRDASH_NO_OPEN === undefined && process.env.CI === undefined) {
  const [cmd, args] =
    process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => undefined).unref();
}
