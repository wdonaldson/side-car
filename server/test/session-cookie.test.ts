import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LOOPBACK_HOST, tokenCookieName } from '@prdash/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';

// F18 T042 (#678, AC-F18-8.15): the session cookie is named for the port the service listens on, so two copies on one host (a demo and
// the real one) keep two cookies and neither signs the other out. A cookie of another port, or the old name, is not a session.

const TOKEN = 'test-token-0123456789';
const apps: FastifyInstance[] = [];
afterEach(async () => {
  while (apps.length > 0) await apps.pop()?.close();
});
async function listening(token: string): Promise<{ app: FastifyInstance; port: number; base: string }> {
  const webRoot = mkdtempSync(join(tmpdir(), 'prdash-web-'));
  writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>PR Review Dash</title>');
  const app = await buildApp({ token, webRoot });
  apps.push(app);
  await app.listen({ host: LOOPBACK_HOST, port: 0 });
  const port = (app.server.address() as { port: number }).port;
  return { app, port, base: `http://${LOOPBACK_HOST}:${String(port)}` };
}
const cookieName = (res: Response): string | undefined => /^([^=]+)=/.exec(res.headers.get('set-cookie') ?? '')?.[1];

describe('the session cookie @AC-F18-8.15', () => {
  it('is named for the port the service listens on', async () => {
    const a = await listening(TOKEN);
    const res = await fetch(`${a.base}/?token=${TOKEN}`);
    expect(res.status).toBe(200);
    expect(cookieName(res)).toBe(tokenCookieName(a.port));
  });

  it('is accepted on its own port, and the old name and another port\'s name are not a session', async () => {
    const a = await listening(TOKEN);
    const get = (cookie: string) => fetch(`${a.base}/api/health`, { headers: { cookie } });
    expect((await get(`${tokenCookieName(a.port)}=${TOKEN}`)).status).toBe(200);
    expect((await get(`prdash_token=${TOKEN}`)).status).toBe(401);
    expect((await get(`${tokenCookieName(a.port + 1)}=${TOKEN}`)).status).toBe(401);
  });

  it('keeps two copies on one host apart: each one\'s cookie opens only that copy', async () => {
    const one = await listening('first-token-0123456789');
    const two = await listening('second-token-0123456789');
    const jar = `${tokenCookieName(one.port)}=first-token-0123456789; ${tokenCookieName(two.port)}=second-token-0123456789`;
    // One browser, both cookies (a browser sends every cookie of the host, whatever the port): both copies stay signed in.
    expect((await fetch(`${one.base}/api/health`, { headers: { cookie: jar } })).status).toBe(200);
    expect((await fetch(`${two.base}/api/health`, { headers: { cookie: jar } })).status).toBe(200);
    // And opening the second does not replace the first's cookie.
    const set = await fetch(`${two.base}/?token=second-token-0123456789`);
    expect(cookieName(set)).not.toBe(tokenCookieName(one.port));
  });

  it('without a socket (an injected request) takes the port from the Host header', async () => {
    const webRoot = mkdtempSync(join(tmpdir(), 'prdash-web-'));
    writeFileSync(join(webRoot, 'index.html'), '<!doctype html>');
    const app = await buildApp({ token: TOKEN, webRoot });
    apps.push(app);
    const res = await app.inject({ url: `/?token=${TOKEN}`, headers: { host: '127.0.0.1:4777' } });
    expect(String(res.headers['set-cookie'])).toContain('prdash_token_4777=');
    expect((await app.inject({ url: '/api/health', headers: { host: '127.0.0.1:4777' }, cookies: { prdash_token_4777: TOKEN } })).statusCode).toBe(200);
  });
});
