/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { createFixedClock } from '../src/index.js';
import { start } from './helpers.js';

const WEB = '/repos/harbor-works/web-app';
const RESET = Date.parse('2026-03-02T10:00:00Z') / 1000 + 3600;

describe('faults set on the server', () => {
  it('primary rate limit: 403 with an exhausted budget and a reset time', async () => {
    const { mock, get } = await start({ clock: createFixedClock('2026-03-02T10:00:00Z') });
    mock.faults.add({ kind: 'primary-rate-limit' });
    const res = await get(`${WEB}/pulls`);
    expect(res.status).toBe(403);
    expect(res.json<any>().message).toMatch(/^API rate limit exceeded/);
    expect(res.headers['x-ratelimit-remaining']).toBe('0');
    expect(res.headers['x-ratelimit-limit']).toBe('5000');
    expect(Number(res.headers['x-ratelimit-reset'])).toBe(RESET);
    expect(res.headers['retry-after']).toBeUndefined();
    const rl = (await get('/rate_limit')).json<any>();
    expect(rl.resources.core.remaining).toBe(0);
  });

  it('primary rate limit can answer 429', async () => {
    const { mock, get } = await start();
    mock.faults.add({ kind: 'primary-rate-limit', status: 429 });
    expect((await get(`${WEB}/pulls`)).status).toBe(429);
  });

  it('secondary rate limit: 403 with retry-after and budget left', async () => {
    const { mock, get } = await start();
    mock.faults.add({ kind: 'secondary-rate-limit', retryAfterSeconds: 45 });
    const res = await get(`${WEB}/pulls`);
    expect(res.status).toBe(403);
    expect(res.json<any>().message).toMatch(/secondary rate limit/);
    expect(res.headers['retry-after']).toBe('45');
    expect(Number(res.headers['x-ratelimit-remaining'])).toBeGreaterThan(0);
  });

  it('expired token: 401 Bad credentials even for a known token', async () => {
    const { mock, get } = await start();
    mock.faults.add({ kind: 'expired-token' });
    const res = await get('/user');
    expect(res.status).toBe(401);
    expect(res.json<any>().message).toBe('Bad credentials');
  });

  it('SSO required: 403 with the X-GitHub-SSO header, for the named org only', async () => {
    const { mock, get } = await start();
    mock.faults.add({ kind: 'sso-required', org: 'harbor-works' });
    const res = await get(`${WEB}/pulls`);
    expect(res.status).toBe(403);
    expect(String(res.headers['x-github-sso'])).toMatch(/^required; url=https?:\/\/.+harbor-works/);
    expect(res.json<any>().message).toMatch(/SAML/);
    expect((await get('/user')).status).toBe(200);
  });

  it('server error: the chosen 5xx, default 500', async () => {
    const { mock, get } = await start();
    mock.faults.add({ kind: 'server-error', status: 503 });
    expect((await get(`${WEB}/pulls`)).status).toBe(503);
    mock.faults.clear();
    mock.faults.add({ kind: 'server-error' });
    expect((await get(`${WEB}/pulls`)).status).toBe(500);
  });

  it('latency: sleeps through the injected sleep, then answers normally', async () => {
    const s = await start();
    s.mock.faults.add({ kind: 'latency', ms: 250 });
    const res = await s.get(`${WEB}/pulls`);
    expect(res.status).toBe(200);
    expect(s.sleeps).toEqual([250]);
  });

  it('partial pages: ignores a large per_page and keeps Link headers', async () => {
    const { mock, get } = await start();
    mock.faults.add({ kind: 'partial-pages', perPage: 2 });
    const res = await get(`${WEB}/pulls?per_page=100`);
    expect(res.json<any[]>()).toHaveLength(2);
    expect(String(res.headers['link'])).toContain('rel="next"');
  });

  it('times: a fault applies that many requests, then goes away', async () => {
    const { mock, get } = await start();
    mock.faults.add({ kind: 'server-error', times: 2 });
    expect([(await get('/user')).status, (await get('/user')).status, (await get('/user')).status]).toEqual([500, 500, 200]);
  });

  it('pathPrefix: a fault touches only matching paths', async () => {
    const { mock, get } = await start();
    mock.faults.add({ kind: 'server-error', pathPrefix: '/repos/harbor-works/jobs' });
    expect((await get(`${WEB}/pulls`)).status).toBe(200);
    expect((await get('/repos/harbor-works/jobs/pulls')).status).toBe(500);
  });

  it('can be set at construction, listed and cleared', async () => {
    const { mock, get } = await start({ faults: [{ kind: 'server-error' }] });
    expect(mock.faults.list()).toHaveLength(1);
    expect((await get('/user')).status).toBe(500);
    mock.faults.clear();
    expect((await get('/user')).status).toBe(200);
  });

  it('/rate_limit stays readable under a rate-limit fault but not under a server error', async () => {
    const { mock, get } = await start();
    mock.faults.add({ kind: 'secondary-rate-limit' });
    expect((await get('/rate_limit')).status).toBe(200);
    mock.faults.clear();
    mock.faults.add({ kind: 'server-error' });
    expect((await get('/rate_limit')).status).toBe(500);
  });

  it('faults do not hide a missing credential', async () => {
    const { mock } = await start();
    mock.faults.add({ kind: 'server-error' });
    const res = await mock.app.inject({ method: 'GET', url: '/user' });
    expect(res.statusCode).toBe(401);
  });
});

describe('faults chosen per request', () => {
  it('reads the x-mock-fault header: name and optional argument', async () => {
    const { get, sleeps } = await start();
    expect((await get('/user', { 'x-mock-fault': 'server-error:502' })).status).toBe(502);
    expect((await get('/user', { 'x-mock-fault': 'secondary-rate-limit:30' })).headers['retry-after']).toBe('30');
    expect((await get('/user', { 'x-mock-fault': 'expired-token' })).status).toBe(401);
    expect((await get('/user', { 'x-mock-fault': 'sso-required' })).status).toBe(403);
    expect((await get('/user', { 'x-mock-fault': 'primary-rate-limit' })).status).toBe(403);
    expect((await get(`${WEB}/pulls?per_page=100`, { 'x-mock-fault': 'partial-pages:1' })).json<any[]>()).toHaveLength(1);
    expect((await get('/user', { 'x-mock-fault': 'latency:75' })).status).toBe(200);
    expect(sleeps).toEqual([75]);
  });

  it('combines faults with commas, and does not leak into the next request', async () => {
    const { get, sleeps } = await start();
    const res = await get('/user', { 'x-mock-fault': 'latency:10,server-error' });
    expect(res.status).toBe(500);
    expect(sleeps).toEqual([10]);
    expect((await get('/user')).status).toBe(200);
  });

  it('rejects an unknown fault name loudly', async () => {
    const { get } = await start();
    const res = await get('/user', { 'x-mock-fault': 'meteor-strike' });
    expect(res.status).toBe(400);
    expect(res.json<any>().message).toContain('meteor-strike');
  });
});
