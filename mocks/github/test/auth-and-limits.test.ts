import { describe, expect, it } from 'vitest';
import { createFixedClock } from '../src/index.js';
import { AUTH, TOKEN, start } from './helpers.js';

describe('authentication', () => {
  it('rejects a request with no credentials', async () => {
    const { mock } = await start();
    const res = await mock.app.inject({ method: 'GET', url: '/user' });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ message: 'Bad credentials' });
  });

  it('rejects an unknown token, and a real-looking one, without echoing it', async () => {
    const s = await start();
    const real = `ghp_${'a'.repeat(36)}`;
    for (const t of ['mock-token-unknown', real]) {
      const res = await s.mock.app.inject({ method: 'GET', url: '/user', headers: { authorization: `Bearer ${t}` } });
      expect(res.statusCode).toBe(401);
      expect(res.body).not.toContain(t);
    }
    expect(s.logs.text()).not.toContain(real);
  });

  it('accepts both Bearer and token schemes', async () => {
    const { mock } = await start();
    for (const authorization of [`Bearer ${TOKEN}`, `token ${TOKEN}`]) {
      const res = await mock.app.inject({ method: 'GET', url: '/user', headers: { authorization } });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ login: 'priya-raman', type: 'User' });
    }
    const basic = await mock.app.inject({ method: 'GET', url: '/user', headers: { authorization: `Basic ${TOKEN}` } });
    expect(basic.statusCode).toBe(401);
  });

  it('never logs a token, and logs under the mock namespace with a stable event', async () => {
    const s = await start();
    await s.get('/user');
    await s.mock.app.inject({ method: 'GET', url: '/user', headers: { authorization: 'Bearer mock-token-wrong' } });
    expect(s.logs.text()).not.toContain(TOKEN);
    expect(s.logs.text()).not.toContain('mock-token-wrong');
    const entries = s.logs.entries().filter((e) => e['evt'] === 'mock.github.request');
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ ns: 'prdash:mocks:github', data: { method: 'GET', path: '/user', status: 200, login: 'priya-raman' } });
    expect(entries[1]).toMatchObject({ data: { status: 401 } });
  });
});

describe('rate limit headers and /rate_limit', () => {
  it('stamps every authenticated response and counts requests', async () => {
    const { get } = await start();
    const a = await get('/user');
    const b = await get('/user');
    expect(a.headers['x-ratelimit-limit']).toBe('5000');
    expect(a.headers['x-ratelimit-remaining']).toBe('4999');
    expect(b.headers['x-ratelimit-remaining']).toBe('4998');
    expect(b.headers['x-ratelimit-used']).toBe('2');
    expect(b.headers['x-ratelimit-resource']).toBe('core');
    const clock = Date.parse('2026-03-02T10:00:00Z') / 1000;
    expect(Number(b.headers['x-ratelimit-reset'])).toBe(clock + 3600);
  });

  it('reports the budget at /rate_limit without spending it, and resets with the clock', async () => {
    const clock = createFixedClock('2026-03-02T10:00:00Z');
    const { get } = await start({ clock });
    await get('/user');
    const r = (await get('/rate_limit')).json<{ resources: { core: { limit: number; remaining: number; used: number; reset: number } }; rate: { remaining: number } }>();
    expect(r.resources.core).toMatchObject({ limit: 5000, remaining: 4999, used: 1 });
    expect(r.rate.remaining).toBe(4999);
    expect((await get('/rate_limit')).json<typeof r>().resources.core.remaining).toBe(4999);
    clock.advance(3601_000);
    const after = await get('/user');
    expect(after.headers['x-ratelimit-remaining']).toBe('4999');
  });
});

describe('GitHub Enterprise Server paths', () => {
  it('serves the same endpoints under /api/v3 and says it is Enterprise Server', async () => {
    const { get } = await start();
    const dotcom = await get('/repos/contoso/web-app/pulls');
    const ghes = await get('/api/v3/repos/contoso/web-app/pulls');
    expect(ghes.status).toBe(200);
    // Same data; only the URLs inside it carry the /api/v3 prefix.
    expect(JSON.parse(ghes.body.replaceAll('/api/v3', ''))).toEqual(dotcom.json());
    expect(ghes.body).toContain('/api/v3/repos/contoso/web-app/pulls/101');
    expect(ghes.headers['x-github-enterprise-version']).toBeDefined();
    expect(dotcom.headers['x-github-enterprise-version']).toBeUndefined();
    expect((await get('/api/v3/rate_limit')).status).toBe(200);
    expect((await get('/api/v3/user')).status).toBe(200);
  });

  it('builds Link headers on the prefix the client used', async () => {
    const { get } = await start();
    const res = await get('/api/v3/repos/contoso/web-app/pulls?per_page=1');
    expect(String(res.headers['link'])).toContain('/api/v3/repos/contoso/web-app/pulls?');
  });
});

describe('unknown endpoints fail loudly', () => {
  it('answers 501 naming the method and path', async () => {
    const { get } = await start();
    const res = await get('/repos/contoso/web-app/branches/main/protection');
    expect(res.status).toBe(501);
    expect(res.json<{ message: string }>().message).toBe('Mock GitHub does not implement GET /repos/contoso/web-app/branches/main/protection');
  });

  it('refuses a write the mock has no endpoint for, and logs the attempt', async () => {
    const { mock } = await start();
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      const url = '/repos/contoso/web-app/pulls/101/labels';
      const res = await (method === 'DELETE'
        ? mock.app.inject({ method, url, headers: AUTH })
        : mock.app.inject({ method, url, headers: AUTH, payload: {} }));
      expect(res.statusCode, method).toBe(501);
      expect(res.json<{ message: string }>().message).toContain(`${method} /repos/contoso/web-app/pulls/101/labels`);
    }
    expect(mock.writeLog.list().map((w) => [w.method, w.status])).toEqual([['POST', 501], ['PUT', 501], ['PATCH', 501], ['DELETE', 501]]);
  });

  it('still asks for credentials before reporting 501', async () => {
    const { mock } = await start();
    const res = await mock.app.inject({ method: 'GET', url: '/nothing/here' });
    expect(res.statusCode).toBe(401);
  });
});
