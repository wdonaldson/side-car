import { describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient, tokenCookieName } from '../src/index.js';

// F18 T041 and T042 (#678; AC-F18-8.14, 8.15): a 401 is a lost session, said once and never as "the reply is not JSON"; the session
// cookie's name is unique to the port so two copies on one host do not sign each other out.

const reply = (status: number, body: string, type = 'text/plain'): typeof fetch =>
  (() => Promise.resolve(new Response(body, { status, headers: { 'content-type': type } }))) as unknown as typeof fetch;

describe('the shared client on a 401 @AC-F18-8.14', () => {
  it('says unauthorized, not "the reply is not JSON", whatever the body is', async () => {
    const api = createApiClient({ fetch: reply(401, 'Run `prdash open` to open PR Review Dash.') });
    const err = await api.queue().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 401, code: 'unauthorized' });
    expect((err as ApiError).message).not.toMatch(/not JSON/);
  });

  it('calls onUnauthorized once however many calls fail, and for no other status', async () => {
    const onUnauthorized = vi.fn();
    const lost = createApiClient({ fetch: reply(401, 'no'), onUnauthorized });
    await lost.queue().catch(() => undefined);
    await lost.history().catch(() => undefined);
    await lost.sources().catch(() => undefined);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    const other = vi.fn();
    for (const status of [400, 403, 404, 500]) await createApiClient({ fetch: reply(status, '{"error":"x","detail":"y"}', 'application/json'), onUnauthorized: other }).queue().catch(() => undefined);
    const offline = createApiClient({ fetch: (() => Promise.reject(new TypeError('Failed to fetch'))) as typeof fetch, onUnauthorized: other });
    await offline.queue().catch(() => undefined);
    expect(other).not.toHaveBeenCalled();
  });

  it('still reads a 401 that carries a JSON error as unauthorized', async () => {
    const api = createApiClient({ fetch: reply(401, '{"error":"unauthorized","detail":"no"}', 'application/json') });
    await expect(api.queue()).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
  });
});

describe('the session cookie @AC-F18-8.15', () => {
  it('is named for the port, so two copies on one host keep two cookies', () => {
    expect(tokenCookieName(4777)).toBe('prdash_token_4777');
    expect(tokenCookieName(4317)).not.toBe(tokenCookieName(4318));
  });
});
