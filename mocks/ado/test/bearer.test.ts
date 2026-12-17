import { describe, expect, it } from 'vitest';
import { ORG, basic, defaultScenarioJson, start } from './helpers.js';

// F12 T005: a command-line login (`az account get-access-token`) sends its token as Bearer, a PAT as Basic. The mock accepts
// each only in its own scheme, so a test can tell which one a credential used, and the request log says so.

const URL = `${ORG}/projects?api-version=7.1`;
const withEntra = (): unknown => {
  const s = defaultScenarioJson();
  s.ado.tokens.push({ value: 'mock-ado-entra-priya', identity: 'priya-raman', bearerOnly: true });
  return s;
};

describe('Bearer and Basic on Azure DevOps Services', () => {
  it('accepts a command-line login’s token as Bearer, and a PAT as Basic', async () => {
    const { mock } = await start({ scenario: withEntra() });
    expect((await mock.app.inject({ method: 'GET', url: URL, headers: { authorization: 'Bearer mock-ado-entra-priya' } })).statusCode).toBe(200);
    expect((await mock.app.inject({ method: 'GET', url: URL, headers: { authorization: basic('mock-ado-pat-tomas') } })).statusCode).toBe(200);
  });

  it('refuses each token in the other scheme', async () => {
    const { mock } = await start({ scenario: withEntra() });
    const status = async (authorization: string): Promise<number> => (await mock.app.inject({ method: 'GET', url: URL, headers: { authorization } })).statusCode;
    expect(await status(basic('mock-ado-entra-priya'))).toBe(401);
    expect(await status('Bearer mock-ado-pat-tomas')).toBe(401);
    expect(await status('Bearer mock-ado-nope')).toBe(401);
  });

  it('records the scheme of every call in the request log, never the credential', async () => {
    const { mock } = await start({ scenario: withEntra() });
    await mock.app.inject({ method: 'GET', url: URL, headers: { authorization: 'Bearer mock-ado-entra-priya' } });
    await mock.app.inject({ method: 'GET', url: URL, headers: { authorization: basic('mock-ado-pat-tomas') } });
    await mock.app.inject({ method: 'GET', url: URL, headers: { authorization: 'Digest abc' } });
    const log = mock.requestLog.list();
    expect(log.map((r) => [r.auth, r.status])).toEqual([['bearer', 200], ['basic', 200], ['other', 401]]);
    expect(log[0]).toMatchObject({ login: 'priya-raman' });
    expect(JSON.stringify(log)).not.toContain('mock-ado');
  });

  it('keeps every PAT in the default scenario Basic-only', async () => {
    const { mock } = await start();
    expect((await mock.app.inject({ method: 'GET', url: URL, headers: { authorization: 'Bearer mock-ado-pat-tomas' } })).statusCode).toBe(401);
  });
});
