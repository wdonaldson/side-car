import { loadScenario } from '@prdash/mock-shared';
import { describe, expect, it } from 'vitest';
import { createFixedClock } from '../src/index.js';
import { start } from './helpers.js';

// F12 T005: what a token that expires looks like from the outside, so the credentials section can read it (T001's
// `tokenExpiresAt`) and warn before it lapses.

const EXPIRY = 'github-authentication-token-expiration';
const expiring = (): unknown => loadScenario('token-expiring');

describe('a token with an expiry', () => {
  it('says when it expires on every answer, in the form GitHub uses', async () => {
    const { get } = await start({ scenario: expiring() });
    for (const url of ['/user', '/user/orgs', '/rate_limit']) expect((await get(url)).headers[EXPIRY], url).toBe('2026-03-09 10:00:00 UTC');
  });

  it('sends no expiry header for a token that does not expire', async () => {
    const { mock } = await start({ scenario: expiring() });
    const res = await mock.app.inject({ method: 'GET', url: '/user', headers: { authorization: 'Bearer mock-token-tomas' } });
    expect(res.statusCode).toBe(200);
    expect(res.headers[EXPIRY]).toBeUndefined();
  });

  it('sends no expiry header in the default scenario', async () => {
    const { get } = await start();
    expect((await get('/user')).headers[EXPIRY]).toBeUndefined();
  });

  it('is refused once the mock’s clock passes the expiry, as an expired token is', async () => {
    const clock = createFixedClock('2026-03-02T10:00:00Z');
    const { get } = await start({ scenario: expiring(), clock });
    expect((await get('/user')).status).toBe(200);
    clock.advance(6 * 86_400_000);
    expect((await get('/user')).status).toBe(200);
    clock.advance(86_400_000);
    const late = await get('/user');
    expect(late.status).toBe(401);
    expect(late.json<{ message: string }>().message).toBe('Bad credentials');
  });

  it('keeps the scopes header alongside, so one call reads both', async () => {
    const { get } = await start({ scenario: expiring() });
    expect((await get('/user')).headers['x-oauth-scopes']).toBe('repo, read:org');
  });

  it('is a scenario the control API lists', async () => {
    const { mock } = await start();
    const res = await mock.app.inject({ method: 'GET', url: '/__mock/scenario' });
    expect(res.json<{ available: string[] }>().available).toContain('token-expiring');
  });
});
