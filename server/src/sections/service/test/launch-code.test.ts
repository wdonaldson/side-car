import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../../app.js';
import { tokenPath } from '../data-dir.js';
import { LAUNCH_PARAM, LAUNCH_TTL_MS, createLaunchVerifier, issueLaunchCode, readToken, removeToken, writeToken } from '../launch-code.js';

// ADR-0020, threat LS-I2 and its residual risk (#27): `prdash open` must not put the launch token in a URL, in the
// terminal or in browser history. The token sits in an owner-only file, rotated at every service start; `open` turns it
// into a launch code that proves the opener could read the file, works once, and dies in a minute.

const token = 'test-token-0123456789';
const T0 = Date.parse('2026-03-02T10:00:00Z');
const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'prdash-launch-'));
  dirs.push(d);
  return d;
};

describe('the token file', () => {
  it('lives at run/token, holds only the token, and is readable by the owner alone @TM-LOOP-LAUNCH', () => {
    const dir = tmp();
    writeToken(dir, token);
    expect(tokenPath(dir)).toBe(join(dir, 'run', 'token'));
    expect(readFileSync(tokenPath(dir), 'utf8')).toBe(token);
    if (process.platform !== 'win32') {
      expect(statSync(tokenPath(dir)).mode & 0o777).toBe(0o600);
      expect(statSync(join(dir, 'run')).mode & 0o077).toBe(0);
    }
    expect(readToken(dir)).toBe(token);
  });

  it('is replaced, not appended to, and keeps its mode, when a service starts again', () => {
    const dir = tmp();
    writeToken(dir, token);
    writeToken(dir, 'another-token-9876543210');
    expect(readToken(dir)).toBe('another-token-9876543210');
    if (process.platform !== 'win32') expect(statSync(tokenPath(dir)).mode & 0o777).toBe(0o600);
  });

  it('is removed when the service stops, and reads as undefined when there is none', () => {
    const dir = tmp();
    expect(readToken(dir)).toBeUndefined();
    writeToken(dir, token);
    removeToken(dir);
    expect(existsSync(tokenPath(dir))).toBe(false);
    expect(readToken(dir)).toBeUndefined();
  });

  it('is not trusted when it is empty or has a newline in it', () => {
    const dir = tmp();
    writeToken(dir, token);
    writeFileSync(tokenPath(dir), '');
    expect(readToken(dir)).toBeUndefined();
    writeFileSync(tokenPath(dir), `${token}\n`);
    expect(readToken(dir)).toBe(token); // an editor's trailing newline does not break it
  });
});

describe('launch codes', () => {
  it('are accepted once, and only once @TM-LOOP-LAUNCH', () => {
    const v = createLaunchVerifier({ token, now: () => T0 });
    const code = issueLaunchCode(token, T0);
    expect(v.consume(code)).toBe(true);
    expect(v.consume(code)).toBe(false);
  });

  it('do not contain the token, and differ every time', () => {
    const a = issueLaunchCode(token, T0);
    const b = issueLaunchCode(token, T0);
    expect(a).not.toContain(token);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[0-9a-z]+\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{40,}$/);
  });

  it('expire after a minute, and are refused if they claim to come from the future', () => {
    const clock = { now: T0 };
    const v = createLaunchVerifier({ token, now: () => clock.now });
    const fresh = issueLaunchCode(token, T0);
    const late = issueLaunchCode(token, T0);
    const future = issueLaunchCode(token, T0 + 3_600_000);
    clock.now = T0 + LAUNCH_TTL_MS - 1;
    expect(v.consume(fresh)).toBe(true);
    clock.now = T0 + LAUNCH_TTL_MS + 1;
    expect(v.consume(late)).toBe(false);
    clock.now = T0;
    expect(v.consume(future)).toBe(false);
  });

  it('made for another token are refused, and so is anything that is not a code', () => {
    const v = createLaunchVerifier({ token, now: () => T0 });
    expect(v.consume(issueLaunchCode('another-token-9876543210', T0))).toBe(false);
    const [ts, nonce] = issueLaunchCode(token, T0).split('.');
    for (const bad of ['', 'x', 'a.b', 'a.b.c.d', `${ts}.${nonce}.`, `${ts}.${nonce}.AAAA`, token]) expect(v.consume(bad), bad).toBe(false);
    expect(v.consume(undefined as unknown as string)).toBe(false);
  });

  it('are not remembered for ever: used codes are forgotten once they have expired anyway', () => {
    const clock = { now: T0 };
    const v = createLaunchVerifier({ token, now: () => clock.now });
    for (let i = 0; i < 50; i++) v.consume(issueLaunchCode(token, clock.now));
    expect(v.remembered()).toBe(50);
    clock.now += LAUNCH_TTL_MS + 10_000;
    v.consume(issueLaunchCode(token, clock.now));
    expect(v.remembered()).toBe(1);
  });
});

describe('the launch guard takes a launch code in place of the token @TM-LOOP-LAUNCH', () => {
  let app: FastifyInstance;
  const clock = { now: T0 };
  beforeAll(async () => {
    app = await buildApp({ token, webRoot: '/nonexistent-web-root', launch: createLaunchVerifier({ token, now: () => clock.now }) });
  });
  afterAll(async () => app.close());
  const get = (url: string, headers: Record<string, string> = {}) => app.inject({ url, headers: { host: '127.0.0.1:80', ...headers } });

  it('sets the session cookie and sends the browser to the same page without the code, so no credential stays in the address bar', async () => {
    const res = await get(`/?${LAUNCH_PARAM}=${issueLaunchCode(token, clock.now)}`);
    expect(res.statusCode).toBe(302);
    expect(res.headers['location']).toBe('/');
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toContain('prdash_token_80=');
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    const next = await get('/api/health', { cookie: cookie.split(';')[0] as string });
    expect(next.statusCode).toBe(200);
  });

  it('refuses the same code a second time, a wrong one, and a repeated parameter', async () => {
    const code = issueLaunchCode(token, clock.now);
    expect((await get(`/?${LAUNCH_PARAM}=${code}`)).statusCode).toBe(302);
    expect((await get(`/?${LAUNCH_PARAM}=${code}`)).statusCode).toBe(401);
    expect((await get(`/?${LAUNCH_PARAM}=nonsense`)).statusCode).toBe(401);
    const a = issueLaunchCode(token, clock.now);
    const b = issueLaunchCode(token, clock.now);
    expect((await get(`/?${LAUNCH_PARAM}=${a}&${LAUNCH_PARAM}=${b}`)).statusCode).toBe(401);
  });

  it('still applies the Host and Origin checks first, so a code is no use to another site', async () => {
    const code = issueLaunchCode(token, clock.now);
    expect((await get(`/?${LAUNCH_PARAM}=${code}`, { host: 'evil.example' })).statusCode).toBe(403);
    expect((await get(`/?${LAUNCH_PARAM}=${code}`, { origin: 'http://evil.example' })).statusCode).toBe(403);
    // A refused request did not spend it.
    expect((await get(`/?${LAUNCH_PARAM}=${code}`)).statusCode).toBe(302);
  });

  it('keeps the path it was asked for, drops every query parameter, and the token query still works as before', async () => {
    const res = await get(`/some/page?${LAUNCH_PARAM}=${issueLaunchCode(token, clock.now)}&x=1`);
    expect(res.headers['location']).toBe('/some/page');
    expect((await get(`/api/health?token=${token}`)).statusCode).toBe(200);
  });
});
