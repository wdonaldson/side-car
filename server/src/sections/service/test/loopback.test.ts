import { readdirSync, readFileSync, statSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { LOOPBACK_HOST } from '@prdash/shared';
import { buildApp } from '../../../app.js';
import { hostAllowed, isLoopbackAddress, originAllowed } from '../launch-guard.js';

const token = 'test-token-0123456789';
const wrongSameLength = 'x'.repeat(token.length);
const get = (app: FastifyInstance, headers: Record<string, string>, url = `/api/health?token=${token}`) => app.inject({ url, headers });

let app: FastifyInstance;
beforeAll(async () => {
  app = await buildApp({ token, webRoot: '/nonexistent-web-root' });
});
afterAll(async () => app.close());

/** A real request to a real socket, so Host and Origin are exactly what the test writes. */
function raw(port: number, headers: Record<string, string>, method = 'GET', path = `/api/health?token=${token}`, host = LOOPBACK_HOST) {
  return new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }>((resolve, reject) => {
    const req = httpRequest({ host, port, method, path, headers }, (res) => {
      let body = '';
      res.on('data', (c: Buffer) => (body += c.toString()));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function listening(listenHost: string): Promise<{ server: FastifyInstance; port: number }> {
  const server = await buildApp({ token, webRoot: '/nonexistent-web-root' });
  await server.listen({ host: listenHost, port: 0 });
  return { server, port: (server.server.address() as AddressInfo).port };
}

describe('loopback binding @AC-F00-4.1', () => {
  it('listens on 127.0.0.1 and nowhere else @TM-LOOP-BIND', async () => {
    expect(LOOPBACK_HOST).toBe('127.0.0.1');
    const { server } = await listening(LOOPBACK_HOST);
    try {
      expect((server.server.address() as AddressInfo).address).toBe('127.0.0.1');
    } finally {
      await server.close();
    }
  });

  it('has no source that binds a wildcard or a configurable address @TM-LOOP-BIND', () => {
    const root = fileURLToPath(new URL('../../../', import.meta.url));
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
          if (name !== 'test' && name !== 'node_modules') walk(path);
        } else if (name.endsWith('.ts')) files.push(path);
      }
    };
    walk(root);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      // The sample-pack builder (dev tooling, never in the release) starts the mock platforms, whose own `listen` binds loopback only.
      if (file.endsWith('/bin/build-sample-pack.ts')) continue;
      const text = readFileSync(file, 'utf8');
      expect(text, `${file} names a wildcard address`).not.toMatch(/['"`](0\.0\.0\.0|::|\[::\])['"`]/);
      for (const m of text.matchAll(/\.listen\(\s*\{([^}]*)\}/g)) {
        expect(m[1], `${file} listens on something other than LOOPBACK_HOST`).toMatch(/host:\s*LOOPBACK_HOST\b/);
      }
      expect(text, `${file} listens with a bare port or address`).not.toMatch(/\.listen\(\s*[^{\s)]/);
    }
  });

  const external = Object.values(networkInterfaces())
    .flat()
    .find((i) => i !== undefined && i.family === 'IPv4' && !i.internal);

  it.skipIf(external === undefined)('refuses a request that arrives on a non-loopback address even if the socket is wide open @TM-LOOP-IFACE', async () => {
    const { server, port } = await listening('0.0.0.0');
    try {
      const viaLoopback = await raw(port, { host: `127.0.0.1:${port}` });
      expect(viaLoopback.status).toBe(200);
      const viaLan = await raw(port, { host: `127.0.0.1:${port}` }, 'GET', `/api/health?token=${token}`, external?.address);
      expect(viaLan.status).toBe(403);
    } finally {
      await server.close();
    }
  });

  it('knows which addresses are loopback', () => {
    for (const a of ['127.0.0.1', '127.0.0.2', '::1', '::ffff:127.0.0.1']) expect(isLoopbackAddress(a), a).toBe(true);
    for (const a of ['0.0.0.0', '::', '192.168.1.5', '10.0.0.1', '::ffff:10.0.0.1', '']) expect(isLoopbackAddress(a), a).toBe(false);
  });
});

describe('Host header @AC-F00-4.1', () => {
  it('accepts the loopback names with the port the socket has', () => {
    for (const h of ['127.0.0.1:4317', 'localhost:4317', '[::1]:4317', 'LOCALHOST:4317']) expect(hostAllowed(h, 4317), h).toBe(true);
  });

  it('treats a Host with no port as port 80, so it only matches a service that listens on 80 @TM-LOOP-HOST', () => {
    expect(hostAllowed('127.0.0.1', 4317)).toBe(false);
    expect(hostAllowed('localhost', 4317)).toBe(false);
    expect(hostAllowed('127.0.0.1', 80)).toBe(true);
    expect(hostAllowed('localhost:80', 80)).toBe(true);
  });

  it('rejects every other name, including look-alikes and a missing header @TM-LOOP-HOST', () => {
    const bad = ['evil.example', 'evil.example:4317', '127.0.0.1.evil.example:4317', 'localhost.evil.example', 'xlocalhost', '0.0.0.0:4317', '192.168.1.5:4317', '[::]:4317', '127.0.0.1@evil.example', '127.0.0.1:4317, evil.example', '', undefined];
    for (const h of bad) expect(hostAllowed(h, 4317), String(h)).toBe(false);
  });

  it('rejects a port that is not the one the service listens on', () => {
    expect(hostAllowed('127.0.0.1:9999', 4317)).toBe(false);
  });

  it('answers 403 and never reaches the token check @TM-LOOP-HOST', async () => {
    const res = await get(app, { host: 'evil.example' });
    expect(res.statusCode).toBe(403);
    expect(res.body).not.toContain(token);
    expect((await get(app, { host: '127.0.0.1.evil.example' })).statusCode).toBe(403);
  });

  it('rejects a rebound name over a real socket @TM-LOOP-HOST', async () => {
    const { server, port } = await listening(LOOPBACK_HOST);
    try {
      expect((await raw(port, { host: `rebind.example:${port}` })).status).toBe(403);
      expect((await raw(port, { host: `127.0.0.1:${port + 1}` })).status).toBe(403);
      expect((await raw(port, { host: '127.0.0.1' })).status).toBe(403);
      expect((await raw(port, { host: `localhost:${port}` })).status).toBe(200);
    } finally {
      await server.close();
    }
  });
});

describe('Origin header @AC-F00-4.1', () => {
  it('accepts an absent Origin and the service own origin only', () => {
    expect(originAllowed(undefined, '127.0.0.1:4317')).toBe(true);
    expect(originAllowed('http://127.0.0.1:4317', '127.0.0.1:4317')).toBe(true);
    expect(originAllowed('http://localhost:4317', '127.0.0.1:4317')).toBe(true);
    expect(originAllowed('http://[::1]:4317', '[::1]:4317')).toBe(true);
  });

  it('rejects a cross-origin, a null origin, another port, another scheme and junk @TM-LOOP-ORIGIN', () => {
    const bad = ['https://evil.example', 'http://evil.example:4317', 'null', 'http://localhost:9999', 'https://127.0.0.1:4317', 'http://127.0.0.1.evil.example:4317', 'file://', 'not a url', '', 'http://127.0.0.1:4317/path'];
    for (const o of bad) expect(originAllowed(o, '127.0.0.1:4317'), o).toBe(false);
  });

  it('answers 403 to a cross-origin request even with the right token @TM-LOOP-ORIGIN', async () => {
    const res = await get(app, { host: 'localhost:80', origin: 'https://evil.example' });
    expect(res.statusCode).toBe(403);
    expect((await get(app, { host: 'localhost:80', origin: 'null' })).statusCode).toBe(403);
    expect((await get(app, { host: 'localhost:80', origin: 'http://localhost:80' })).statusCode).toBe(200);
  });

  it('rejects a cross-origin write attempt before any route runs @TM-LOOP-ORIGIN', async () => {
    const res = await app.inject({ method: 'POST', url: `/api/v1/anything?token=${token}`, headers: { origin: 'https://evil.example' } });
    expect(res.statusCode).toBe(403);
  });
});

describe('launch token @AC-F00-4.1', () => {
  it('refuses a missing token, a wrong token and a wrong token of the right length @TM-LOOP-TOKEN', async () => {
    expect((await app.inject({ url: '/api/health' })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/health?token=nope' })).statusCode).toBe(401);
    expect((await app.inject({ url: `/api/health?token=${wrongSameLength}` })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/health?token=' })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/health', cookies: { prdash_token_80: wrongSameLength } })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/health', cookies: { prdash_token_80: 'short' } })).statusCode).toBe(401);
  });

  it('refuses a token sent as an array or a header @TM-LOOP-TOKEN', async () => {
    expect((await app.inject({ url: `/api/health?token=${token}&token=${token}` })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/health', headers: { 'x-prdash-token': token, authorization: `Bearer ${token}` } })).statusCode).toBe(401);
  });

  it('does not echo the expected token in a refusal @TM-LOOP-TOKEN', async () => {
    const res = await app.inject({ url: '/api/health?token=nope' });
    expect(res.body).not.toContain(token);
    expect(JSON.stringify(res.headers)).not.toContain(token);
  });

  it('sets the token cookie HttpOnly and SameSite=Strict, and accepts it later @TM-LOOP-TOKEN', async () => {
    const first = await app.inject({ url: `/api/health?token=${token}` });
    expect(first.statusCode).toBe(200);
    const cookie = String(first.headers['set-cookie']);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Path=/');
    expect((await app.inject({ url: '/api/health', cookies: { prdash_token_80: token } })).statusCode).toBe(200);
  });
});

describe('no CORS @AC-F00-4.1', () => {
  it('never sends an Access-Control header, on success or on refusal @TM-LOOP-CORS', async () => {
    const responses = [
      await get(app, { host: 'localhost:80', origin: 'http://localhost:80' }),
      await app.inject({ url: '/api/health' }),
      await get(app, { host: 'localhost:80', origin: 'https://evil.example' }),
      await get(app, { host: 'evil.example' }),
    ];
    for (const res of responses) {
      expect(Object.keys(res.headers).filter((h) => h.startsWith('access-control-'))).toEqual([]);
    }
  });

  it('does not answer a cross-origin preflight @TM-LOOP-CORS', async () => {
    const res = await app.inject({
      method: 'OPTIONS',
      url: `/api/health?token=${token}`,
      headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' },
    });
    expect(res.statusCode).toBe(403);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('has no CORS plugin registered @TM-LOOP-CORS', () => {
    expect(app.hasPlugin('@fastify/cors')).toBe(false);
  });
});

describe('response headers @AC-F00-4.1', () => {
  it('sends no-referrer, nosniff and frame-deny on every response, so the launch URL does not leak and the UI cannot be framed @TM-LOOP-HEADERS', async () => {
    const responses = [
      await get(app, { host: 'localhost:80' }),
      await get(app, { host: 'localhost:80' }, '/'),
      await app.inject({ url: '/api/health' }),
      await get(app, { host: 'evil.example' }),
    ];
    for (const res of responses) {
      expect(res.headers['referrer-policy']).toBe('no-referrer');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('DENY');
    }
  });
});
