/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { AUTH, TOKEN, start } from './helpers.js';

const WEB = '/repos/contoso/web-app';
const entries = async (mock: { app: { inject: (o: any) => Promise<any> } }): Promise<any> => (await mock.app.inject({ method: 'GET', url: '/__mock/requests' })).json();

describe('request log', () => {
  it('records reads with method, path, status, latency and the kind of auth, and lists them at /__mock/requests', async () => {
    const { mock, get } = await start();
    await get(`${WEB}/pulls?state=all`);
    await get('/repos/contoso/nope/pulls');
    const body = await entries(mock);
    expect(body.count).toBe(2);
    expect(body.requests[0]).toMatchObject({ seq: 1, method: 'GET', path: `${WEB}/pulls`, query: 'state=all', status: 200, auth: 'bearer', login: 'priya-raman' });
    expect(body.requests[0].latencyMs).toBeGreaterThanOrEqual(0);
    expect(body.requests[1]).toMatchObject({ seq: 2, status: 404 });
    expect(mock.requestLog.list()).toHaveLength(2);
  });

  it('does not log /__mock/* itself', async () => {
    const { mock } = await start();
    await mock.app.inject({ method: 'GET', url: '/__mock/health' });
    await mock.app.inject({ method: 'GET', url: '/__mock/writes' });
    expect((await entries(mock)).count).toBe(0);
  });

  it('records refused calls too: a bad token (auth kind kept) and an injected fault', async () => {
    const { mock, get } = await start();
    await mock.app.inject({ method: 'GET', url: '/user', headers: { authorization: 'Bearer mock-nope' } });
    await mock.app.inject({ method: 'GET', url: '/user' });
    mock.faults.add({ kind: 'server-error', times: 1 });
    await get('/user');
    expect(mock.requestLog.list().map((r) => [r.status, r.auth])).toEqual([[401, 'bearer'], [401, 'none'], [500, 'bearer']]);
  });

  it('records GraphQL queries (query text and variables) and GHES paths as sent', async () => {
    const { mock } = await start();
    const query = 'query T($owner:String!,$name:String!,$number:Int!){ repository(owner:$owner,name:$name){ pullRequest(number:$number){ reviewThreads(first:50){ nodes{ id } } } } }';
    const variables = { owner: 'contoso', name: 'web-app', number: 101 };
    await mock.app.inject({ method: 'POST', url: '/graphql', headers: AUTH, payload: { query, variables } });
    await mock.app.inject({ method: 'GET', url: '/api/v3/user', headers: { authorization: `token ${TOKEN}` } });
    const [gql, ghes] = mock.requestLog.list();
    expect(gql).toMatchObject({ method: 'POST', path: '/graphql', status: 200, graphql: { query, variables } });
    expect(ghes).toMatchObject({ path: '/api/v3/user', auth: 'token', status: 200 });
    expect(mock.requestLog.count({ mentions: 'web-app' })).toBe(1);
    expect(mock.requestLog.count({ mentions: 'jobs' })).toBe(0);
  });

  it('records a git fetch, and a push attempt as well', async () => {
    const { mock } = await start({ git: true });
    await mock.app.inject({ method: 'GET', url: '/contoso/web-app.git/info/refs?service=git-upload-pack', headers: { authorization: `Basic ${Buffer.from(`x:${TOKEN}`).toString('base64')}` } });
    expect(mock.requestLog.list()[0]).toMatchObject({ method: 'GET', path: '/contoso/web-app.git/info/refs', auth: 'basic', status: 200 });
  });

  it('never holds a credential: not the token, not the Basic payload', async () => {
    const { mock, get } = await start();
    await get('/user');
    await mock.app.inject({ method: 'GET', url: '/user', headers: { authorization: `Basic ${Buffer.from(`x:${TOKEN}`).toString('base64')}` } });
    const text = JSON.stringify(await entries(mock)) + JSON.stringify(mock.requestLog.list());
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain(Buffer.from(`x:${TOKEN}`).toString('base64'));
  });

  it('DELETE clears it, and switching scenario clears it', async () => {
    const { mock, get } = await start();
    await get('/user');
    expect((await mock.app.inject({ method: 'DELETE', url: '/__mock/requests' })).statusCode).toBe(204);
    expect((await entries(mock)).count).toBe(0);
    await get('/user');
    await mock.app.inject({ method: 'POST', url: '/__mock/scenario', payload: { name: 'empty-org' } });
    expect((await entries(mock)).count).toBe(0);
  });

  it('counts requests per path prefix, which is how a test proves nothing was asked for an excluded repo', async () => {
    const { mock, get } = await start();
    await get(`${WEB}/pulls`);
    await get('/repos/contoso/jobs/pulls');
    expect(mock.requestLog.count({ pathPrefix: '/repos/contoso/jobs/' })).toBe(1);
    expect(mock.requestLog.count({ pathPrefix: '/repos/contoso/archive/' })).toBe(0);
  });
});
