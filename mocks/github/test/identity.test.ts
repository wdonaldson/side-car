/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { defaultScenarioJson, start } from './helpers.js';

// F01 T008, mock first (ADR-0022): what the GitHub connector needs to say who the credential is. `/user` shows an email only
// when the user made it public, and `/user/emails` (the `user:email` scope) is the only place a verified address comes from.

const scenarioWith = (user: Record<string, unknown>, scopes: string[]): unknown => {
  const s = defaultScenarioJson() as any;
  s.users = s.users.map((u: any) => (u.login === 'priya-raman' ? { ...u, ...user } : u));
  s.tokens = s.tokens.map((t: any) => (t.login === 'priya-raman' ? { ...t, scopes } : t));
  return s;
};

describe('identity: /user and /user/emails', () => {
  it('shows no email on /user unless the user made it public', async () => {
    const { get } = await start({ scenario: scenarioWith({ email: 'priya@contoso.example' }, ['repo', 'read:org']) });
    expect((await get('/user')).json<any>()).toMatchObject({ login: 'priya-raman', node_id: expect.any(String), type: 'User', email: null });
    const pub = await start({ scenario: scenarioWith({ email: 'priya@contoso.example', emailPublic: true }, ['repo']) });
    expect((await pub.get('/user')).json<any>().email).toBe('priya@contoso.example');
  });

  it('lists the verified primary email at /user/emails with the user:email scope', async () => {
    const { get } = await start({ scenario: scenarioWith({ email: 'priya@contoso.example' }, ['repo', 'user:email']) });
    const res = await get('/user/emails');
    expect(res.status).toBe(200);
    expect(res.json<any[]>()).toEqual([{ email: 'priya@contoso.example', primary: true, verified: true, visibility: 'private' }]);
  });

  it('answers 404 at /user/emails without the scope, as GitHub does, and an empty list for a user with no email', async () => {
    const without = await start({ scenario: scenarioWith({ email: 'priya@contoso.example' }, ['repo']) });
    expect((await without.get('/user/emails')).status).toBe(404);
    const none = await start({ scenario: scenarioWith({}, ['repo', 'user:email']) });
    expect((await none.get('/user/emails')).json<any[]>()).toEqual([]);
  });

  it('serves both under the Enterprise Server prefix', async () => {
    const { get } = await start({ scenario: scenarioWith({ email: 'priya@contoso.example' }, ['user:email']) });
    expect((await get('/api/v3/user/emails')).status).toBe(200);
    expect((await get('/api/v3/user')).headers['x-github-enterprise-version']).toBeTruthy();
  });

  it('sends x-oauth-scopes for the token, as GitHub does for classic tokens', async () => {
    const { get } = await start({ scenario: scenarioWith({}, ['repo', 'read:org']) });
    expect((await get('/user')).headers['x-oauth-scopes']).toBe('repo, read:org');
  });

  it('rejects a scenario email that is not an address', async () => {
    await expect(start({ scenario: scenarioWith({ email: 'not-an-email' }, ['repo']) })).rejects.toThrow(/email/);
  });
});
