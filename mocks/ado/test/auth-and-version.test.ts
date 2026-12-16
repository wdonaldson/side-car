/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { createFixedClock } from '../src/index.js';
import { AUTH, ORG, P, PAT, REPO, basic, start } from './helpers.js';

describe('authentication on Azure DevOps Services', () => {
  it('answers 203 with a sign-in page when no credentials are sent, as the service does', async () => {
    const { mock } = await start();
    const res = await mock.app.inject({ method: 'GET', url: `${ORG}/projects?api-version=7.1` });
    expect(res.statusCode).toBe(203);
    expect(res.headers['x-tfs-fedauthredirect']).toMatch(/^https?:\/\//);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toMatch(/sign in/i);
  });

  it('answers 401 with a TF400813 error for a PAT it does not know, and does not echo it', async () => {
    const s = await start();
    for (const pat of ['mock-ado-pat-unknown', 'a'.repeat(52)]) {
      const res = await s.mock.app.inject({ method: 'GET', url: `${ORG}/projects?api-version=7.1`, headers: { authorization: basic(pat) } });
      expect(res.statusCode).toBe(401);
      expect(res.headers['www-authenticate']).toMatch(/^Basic/);
      expect(res.json().message).toMatch(/^TF400813: /);
      expect(res.body).not.toContain(pat);
    }
    expect(s.logs.text()).not.toContain('a'.repeat(52));
  });

  it('takes any user name with the PAT (an empty one is usual) and rejects Bearer and malformed headers', async () => {
    const { mock } = await start();
    const url = `${ORG}/projects?api-version=7.1`;
    for (const authorization of [basic(PAT), basic(PAT, 'anyone')]) {
      expect((await mock.app.inject({ method: 'GET', url, headers: { authorization } })).statusCode).toBe(200);
    }
    for (const authorization of [`Bearer ${PAT}`, `Basic ${PAT}`, 'Basic', 'Negotiate abc']) {
      expect((await mock.app.inject({ method: 'GET', url, headers: { authorization } })).statusCode, authorization).toBe(401);
    }
  });

  it('rejects an expired PAT with 401, and starts rejecting one when the clock passes its expiry', async () => {
    const clock = createFixedClock('2026-03-02T10:00:00Z');
    const { mock } = await start({ clock });
    const url = `${ORG}/projects?api-version=7.1`;
    const expired = await mock.app.inject({ method: 'GET', url, headers: { authorization: basic('mock-ado-pat-expired') } });
    expect(expired.statusCode).toBe(401);
    expect(expired.json().message).toMatch(/expired/i);
    const soon = { authorization: basic('mock-ado-pat-priya') };
    expect((await mock.app.inject({ method: 'GET', url, headers: soon })).statusCode).toBe(200);
    clock.advance(3 * 3_600_000);
    expect((await mock.app.inject({ method: 'GET', url, headers: soon })).statusCode).toBe(401);
  });

  it('never logs a PAT or an authorization header, and logs under the mock namespace', async () => {
    const s = await start();
    await s.get(`${ORG}/projects`);
    await s.mock.app.inject({ method: 'GET', url: `${ORG}/projects?api-version=7.1`, headers: { authorization: basic('mock-ado-pat-wrong') } });
    const text = s.logs.text();
    for (const secret of [PAT, 'mock-ado-pat-wrong', Buffer.from(`:${PAT}`).toString('base64')]) expect(text).not.toContain(secret);
    const entries = s.logs.entries().filter((e) => e['evt'] === 'mock.ado.request');
    expect(entries[0]).toMatchObject({ ns: 'prdash:mocks:ado', data: { method: 'GET', status: 200, login: 'tomas-berg' } });
    expect(entries[1]).toMatchObject({ data: { status: 401 } });
  });
});

describe('authentication on Azure DevOps Server', () => {
  it('answers 401 with a Basic challenge when no credentials are sent', async () => {
    const { mock } = await start({ flavor: 'server' });
    const res = await mock.app.inject({ method: 'GET', url: `${ORG}/projects?api-version=7.0` });
    expect(res.statusCode).toBe(401);
    expect(res.headers['www-authenticate']).toMatch(/^Basic/);
    expect(res.json().message).toMatch(/^TF400813: /);
  });
});

describe('api-version', () => {
  it('requires one, and says so the way the service does', async () => {
    const { get } = await start();
    const res = await get(`${P}/git/repositories`, { version: null });
    expect(res.status).toBe(400);
    expect(res.json()).toMatchObject({ typeKey: 'VssInvalidApiResourceVersionException' });
    expect(res.json().message).toMatch(/No api-version was supplied for the "GET" request/);
  });

  it('accepts the versions Services supports, with or without a preview suffix, and the Accept header form', async () => {
    const { get } = await start();
    for (const v of ['5.0', '5.1', '6.0', '6.1', '7.0', '7.1', '7.1-preview', '7.1-preview.1']) {
      expect((await get(`${P}/git/repositories`, { version: v })).status, v).toBe(200);
    }
    const viaAccept = await get(`${P}/git/repositories`, { version: null, headers: { accept: 'application/json;api-version=7.1' } });
    expect(viaAccept.status).toBe(200);
  });

  it('rejects an unsupported version and names the newest it supports', async () => {
    const { get } = await start();
    for (const v of ['9.9', '4.1', '1.0', 'latest', '7.1.2']) {
      const res = await get(`${P}/git/repositories`, { version: v });
      expect(res.status, v).toBe(400);
      expect(res.json().typeKey).toBe('VssVersionOutOfRangeException');
    }
    expect((await get(`${P}/git/repositories`, { version: '9.9' })).json().message).toContain('"7.1"');
  });

  it('Server 2022 stops at 7.0', async () => {
    const { get } = await start({ flavor: 'server' });
    expect((await get(`${P}/git/repositories`, { version: '7.0' })).status).toBe(200);
    expect((await get(`${P}/git/repositories`, { version: '6.0' })).status).toBe(200);
    const res = await get(`${P}/git/repositories`, { version: '7.1' });
    expect(res.status).toBe(400);
    expect(res.json().message).toContain('"7.0"');
  });

  it('requires -preview on preview resources', async () => {
    const { get } = await start();
    const url = `${P}/policy/evaluations?artifactId=x`;
    const res = await get(url, { version: '7.1' });
    expect(res.status).toBe(400);
    expect(res.json().message).toMatch(/under preview.*-preview/s);
    expect((await get(url, { version: '7.1-preview.1' })).status).not.toBe(400);
  });

  it('does not ask connectionData for a version', async () => {
    const { get } = await start();
    expect((await get(`${ORG}/connectionData`, { version: null })).status).toBe(200);
  });
});

describe('organisation and collection URLs', () => {
  it('serves /{org}/{project}/_apis on Services and /{collection}/{project}/_apis on Server', async () => {
    for (const flavor of ['services', 'server'] as const) {
      const { get } = await start({ flavor });
      const version = flavor === 'services' ? '7.1' : '7.0';
      expect((await get(`${P}/git/repositories`, { version })).status, flavor).toBe(200);
      expect((await get(`${ORG}/projects`, { version })).status, flavor).toBe(200);
    }
  });

  it('puts the request host and org in the URLs it returns', async () => {
    const { get } = await start();
    const repo = (await get(`${REPO}`)).json<any>();
    expect(repo.url).toMatch(/^http:\/\/localhost(:\d+)?\/contoso\/[0-9a-f-]{36}\/_apis\/git\/repositories\/[0-9a-f-]{36}$/);
  });

  it('answers 404 for another org or collection, and for a project that does not exist', async () => {
    const { get } = await start();
    expect((await get('/otherorg/_apis/projects')).status).toBe(404);
    const res = await get('/contoso/Nope/_apis/git/repositories');
    expect(res.status).toBe(404);
    expect(res.json().message).toMatch(/^TF200016: /);
  });

  it('finds a project by name or by id', async () => {
    const { get } = await start();
    const project = (await get(`${ORG}/projects/Billing%20Platform`)).json<any>();
    expect((await get(`${ORG}/projects/${project.id}`)).json<any>().name).toBe('Billing Platform');
    expect((await get(`/contoso/${project.id}/_apis/git/repositories`)).json<any>().count).toBe(2);
  });
});

describe('unknown endpoints fail loudly', () => {
  it('answers 501 naming the method and path', async () => {
    const { get } = await start();
    const res = await get(`${P}/build/builds`);
    expect(res.status).toBe(501);
    expect(res.json().message).toBe('Mock Azure DevOps does not implement GET /contoso/Billing%20Platform/_apis/build/builds');
  });

  it('refuses a write the mock has no endpoint for, and logs the attempt', async () => {
    const { mock } = await start();
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      const url = `${REPO}/pullrequests/2001/labels?api-version=7.1`;
      const res = await (method === 'DELETE'
        ? mock.app.inject({ method, url, headers: AUTH })
        : mock.app.inject({ method, url, headers: AUTH, payload: {} }));
      expect(res.statusCode, method).toBe(501);
      expect(res.json().message).toContain(`${method} ${REPO}/pullrequests/2001/labels`);
    }
    expect(mock.writeLog.list().map((w) => [w.method, w.status])).toEqual([['POST', 501], ['PUT', 501], ['PATCH', 501], ['DELETE', 501]]);
  });

  it('asks for credentials before reporting 501', async () => {
    const { mock } = await start();
    expect((await mock.app.inject({ method: 'GET', url: '/contoso/_apis/nothing' })).statusCode).toBe(203);
  });
});

describe('connection data and identities', () => {
  it('says who the PAT belongs to, and what kind of server this is', async () => {
    for (const [flavor, type] of [['services', 'hosted'], ['server', 'onPremises']] as const) {
      const { get } = await start({ flavor });
      const d = (await get(`${ORG}/connectionData`, { version: null })).json<any>();
      expect(d.authenticatedUser).toMatchObject({ providerDisplayName: 'Tomas Berg', isActive: true });
      expect(d.authenticatedUser.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(d.authenticatedUser.properties.Account.$value).toBe('tomas.berg@contoso.example');
      expect(d.deploymentType).toBe(type);
    }
  });

  it('looks identities up by id and by search text', async () => {
    const { get } = await start();
    const found = (await get(`${ORG}/identities?searchFilter=General&filterValue=jun`, { version: '7.1-preview.1' })).json<any>();
    expect(found.count).toBe(1);
    expect(found.value[0]).toMatchObject({ providerDisplayName: 'Jun Takeda', isActive: true, isContainer: false });
    const byId = (await get(`${ORG}/identities?identityIds=${found.value[0].id}`, { version: '7.1-preview.1' })).json<any>();
    expect(byId.value[0].providerDisplayName).toBe('Jun Takeda');
    expect((await get(`${ORG}/identities?searchFilter=General&filterValue=zzz`, { version: '7.1-preview.1' })).json<any>().count).toBe(0);
  });

  it('flags a service identity', async () => {
    const { get } = await start();
    const agent = (await get(`${ORG}/identities?searchFilter=General&filterValue=autofix`, { version: '7.1-preview.1' })).json<any>().value[0];
    expect(agent.properties.SchemaClassName.$value).toBe('Service');
  });
});

describe('health', () => {
  it('answers /__mock/health without a PAT or api-version, and a fault does not touch it', async () => {
    const s = await start();
    s.mock.faults.add({ kind: 'server-error', status: 503 });
    const res = await s.mock.app.inject({ method: 'GET', url: '/__mock/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, mock: 'ado', scenario: 'default' });
  });
});

describe('listen options (ado)', () => {
  it('takes an options object with the loopback host stated, and refuses any other address', async () => {
    const s = await start();
    const url = await s.mock.listen({ host: '127.0.0.1', port: 0 });
    try {
      expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+/);
    } finally {
      await s.mock.close();
    }
    const t = await start();
    await expect(t.mock.listen({ host: '0.0.0.0' as '127.0.0.1' })).rejects.toThrow(/loopback/i);
    await t.mock.close();
  });
});
