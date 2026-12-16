/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { createFixedClock } from '../src/index.js';
import { ORG, P, REPO, start, type Started } from './helpers.js';

const RESET = Date.parse('2026-03-02T10:00:00Z') / 1000;

async function allConfigIds(s: Started, query: string, headers: Record<string, string> = {}): Promise<{ ids: number[]; pages: number }> {
  const ids: number[] = [];
  let token: string | undefined;
  let pages = 0;
  do {
    const res = await s.get(`${P}/policy/configurations?${query}${token ? `&continuationToken=${token}` : ''}`, { headers });
    ids.push(...res.json<any>().value.map((c: any) => c.id));
    token = res.headers['x-ms-continuationtoken'] as string | undefined;
    pages += 1;
  } while (token);
  return { ids, pages };
}

describe('continuation-token paging', () => {
  it('returns x-ms-continuationtoken while there is more, and nothing on the last page', async () => {
    const s = await start();
    const first = await s.get(`${P}/policy/configurations?$top=3`);
    expect(first.json<any>().count).toBe(3);
    expect(first.headers['x-ms-continuationtoken']).toEqual(expect.any(String));
    const { ids, pages } = await allConfigIds(s, '$top=3');
    expect(ids).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(pages).toBe(3);
    expect((await s.get(`${P}/policy/configurations`)).headers['x-ms-continuationtoken']).toBeUndefined();
  });

  it('rejects a continuation token it did not issue', async () => {
    const { get } = await start();
    expect((await get(`${P}/policy/configurations?continuationToken=bogus`)).status).toBe(400);
  });

  it('pages projects the same way', async () => {
    const { get } = await start();
    expect((await get(`${ORG}/projects?$top=1`)).headers['x-ms-continuationtoken']).toBeUndefined();
  });
});

describe('faults set on the server', () => {
  it('throttle: 429 with Retry-After and X-RateLimit headers, and a TF400733 body', async () => {
    const { mock, get } = await start({ clock: createFixedClock('2026-03-02T10:00:00Z') });
    mock.faults.add({ kind: 'throttle', retryAfterSeconds: 30 });
    const res = await get(`${P}/git/repositories`);
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('30');
    expect(res.headers['x-ratelimit-remaining']).toBe('0');
    expect(res.headers['x-ratelimit-limit']).toEqual(expect.any(String));
    expect(Number(res.headers['x-ratelimit-reset'])).toBe(RESET + 30);
    expect(res.headers['x-ratelimit-resource']).toEqual(expect.any(String));
    expect(res.headers['x-ratelimit-delay']).toBe('30');
    expect(res.json().message).toMatch(/^TF400733: /);
    expect(res.json().typeKey).toBe('RequestBlockedException');
  });

  it('expired PAT: 401 TF400813 even for a known token', async () => {
    const { mock, get } = await start();
    mock.faults.add({ kind: 'expired-token' });
    const res = await get(`${P}/git/repositories`);
    expect(res.status).toBe(401);
    expect(res.json().message).toMatch(/^TF400813: /);
  });

  it('server error: the chosen 5xx, default 500', async () => {
    const { mock, get } = await start();
    mock.faults.add({ kind: 'server-error', status: 503 });
    expect((await get(`${P}/git/repositories`)).status).toBe(503);
    mock.faults.clear();
    mock.faults.add({ kind: 'server-error' });
    expect((await get(`${P}/git/repositories`)).status).toBe(500);
  });

  it('latency: sleeps through the injected sleep, then answers normally', async () => {
    const s = await start();
    s.mock.faults.add({ kind: 'latency', ms: 250 });
    expect((await s.get(`${P}/git/repositories`)).status).toBe(200);
    expect(s.sleeps).toEqual([250]);
  });

  it('partial pages: caps page size on continuation and $top lists, so clients must keep going', async () => {
    const s = await start();
    s.mock.faults.add({ kind: 'partial-pages', perPage: 2 });
    const { ids, pages } = await allConfigIds(s, '$top=100');
    expect(ids).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(pages).toBe(4);
    expect((await s.get(`${REPO}/pullrequests?$top=100&searchCriteria.status=all`)).json<any>().count).toBe(2);
  });

  it('times and pathPrefix scope a fault', async () => {
    const { mock, get } = await start();
    mock.faults.add({ kind: 'server-error', times: 2 });
    expect([(await get(`${ORG}/projects`)).status, (await get(`${ORG}/projects`)).status, (await get(`${ORG}/projects`)).status]).toEqual([500, 500, 200]);
    mock.faults.add({ kind: 'server-error', pathPrefix: '/harborworks/Billing%20Platform/_apis/policy' });
    expect((await get(`${P}/git/repositories`)).status).toBe(200);
    expect((await get(`${P}/policy/configurations`)).status).toBe(500);
  });

  it('can be set at construction, listed and cleared; and never hides a missing credential', async () => {
    const { mock, get } = await start({ faults: [{ kind: 'server-error' }] });
    expect(mock.faults.list()).toHaveLength(1);
    expect((await mock.app.inject({ method: 'GET', url: `${ORG}/projects?api-version=7.1` })).statusCode).toBe(203);
    expect((await get(`${ORG}/projects`)).status).toBe(500);
    mock.faults.clear();
    expect((await get(`${ORG}/projects`)).status).toBe(200);
  });
});

describe('faults chosen per request', () => {
  it('reads the x-mock-fault header: name and optional argument', async () => {
    const { get, sleeps } = await start();
    const f = (v: string, url = `${ORG}/projects`) => get(url, { headers: { 'x-mock-fault': v } });
    expect((await f('server-error:502')).status).toBe(502);
    expect((await f('throttle:45')).headers['retry-after']).toBe('45');
    expect((await f('expired-token')).status).toBe(401);
    expect((await f('latency:75')).status).toBe(200);
    expect(sleeps).toEqual([75]);
    expect((await f('partial-pages:1', `${P}/policy/configurations`)).json<any>().count).toBe(1);
  });

  it('combines faults and does not leak into the next request', async () => {
    const { get, sleeps } = await start();
    expect((await get(`${ORG}/projects`, { headers: { 'x-mock-fault': 'latency:10,server-error' } })).status).toBe(500);
    expect(sleeps).toEqual([10]);
    expect((await get(`${ORG}/projects`)).status).toBe(200);
  });

  it('rejects an unknown fault name loudly', async () => {
    const { get } = await start();
    const res = await get(`${ORG}/projects`, { headers: { 'x-mock-fault': 'meteor-strike' } });
    expect(res.status).toBe(400);
    expect(res.json().message).toContain('meteor-strike');
  });
});

describe('real HTTP', () => {
  it('listens on loopback and serves a request', async () => {
    const { mock } = await start();
    const base = await mock.listen(0);
    try {
      expect(base).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      const res = await fetch(`${base}${ORG}/projects?api-version=7.1`, { headers: { authorization: `Basic ${Buffer.from(':mock-ado-pat-tomas').toString('base64')}` } });
      expect(res.status).toBe(200);
      expect(((await res.json()) as { count: number }).count).toBe(1);
    } finally {
      await mock.close();
    }
  });
});
