/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { AUTH, PAT, REPO, basic, start } from './helpers.js';

const entries = async (mock: { app: { inject: (o: any) => Promise<any> } }): Promise<any> => (await mock.app.inject({ method: 'GET', url: '/__mock/requests' })).json();

describe('request log', () => {
  it('records reads with method, path, status, latency and auth kind, and lists them at /__mock/requests', async () => {
    const { mock, get } = await start();
    await get(`${REPO}/pullrequests?searchCriteria.status=active`);
    await get('/contoso/_apis/nope'); // not implemented by the mock
    const body = await entries(mock);
    expect(body.count).toBe(2);
    expect(body.requests[0]).toMatchObject({ seq: 1, method: 'GET', path: `${REPO}/pullrequests`, status: 200, auth: 'basic' });
    expect(body.requests[0].query).toContain('searchCriteria.status=active');
    expect(body.requests[0].latencyMs).toBeGreaterThanOrEqual(0);
    expect(body.requests[1]).toMatchObject({ seq: 2, status: 501 });
  });

  it('does not log /__mock/* itself', async () => {
    const { mock } = await start();
    await mock.app.inject({ method: 'GET', url: '/__mock/health' });
    expect((await entries(mock)).count).toBe(0);
  });

  it('records refused calls too: no credentials, and an injected fault', async () => {
    const { mock, get } = await start();
    await mock.app.inject({ method: 'GET', url: '/contoso/_apis/projects' });
    mock.faults.add({ kind: 'server-error', times: 1 });
    await get('/contoso/_apis/projects');
    expect(mock.requestLog.list().map((r) => [r.status, r.auth])).toEqual([[203, 'none'], [500, 'basic']]);
  });

  it('records a git fetch', async () => {
    const { mock } = await start({ git: true });
    await mock.app.inject({ method: 'GET', url: '/contoso/Billing%20Platform/_git/billing-api/info/refs?service=git-upload-pack', headers: AUTH });
    expect(mock.requestLog.list()[0]).toMatchObject({ method: 'GET', auth: 'basic' });
  });

  it('never holds a credential', async () => {
    const { mock, get } = await start();
    await get('/contoso/_apis/projects');
    const text = JSON.stringify(await entries(mock)) + JSON.stringify(mock.requestLog.list());
    expect(text).not.toContain(PAT);
    expect(text).not.toContain(basic(PAT).slice('Basic '.length));
  });

  it('DELETE clears it, and switching scenario clears it', async () => {
    const { mock, get } = await start();
    await get('/contoso/_apis/projects');
    expect((await mock.app.inject({ method: 'DELETE', url: '/__mock/requests' })).statusCode).toBe(204);
    expect((await entries(mock)).count).toBe(0);
    await get('/contoso/_apis/projects');
    await mock.app.inject({ method: 'POST', url: '/__mock/scenario', payload: { name: 'empty-org' } });
    expect((await entries(mock)).count).toBe(0);
  });

  it('counts requests per path prefix', async () => {
    const { mock, get } = await start();
    await get(`${REPO}/pullrequests`);
    expect(mock.requestLog.count({ pathPrefix: '/contoso/Billing%20Platform/_apis/git/repositories/billing-api/' })).toBe(1);
    expect(mock.requestLog.count({ pathPrefix: '/contoso/Billing%20Platform/_apis/git/repositories/jobs/' })).toBe(0);
  });
});
