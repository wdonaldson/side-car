import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { Type } from '@sinclair/typebox';
import type { ActionContext, ActivityData, ActivityEntry, ConnectorWrites, PrKey, Principal, Ulid } from '@prdash/contracts';
import { ApiError, createApiClient, routes, type RouteDef } from '@prdash/shared';
import { buildApp } from '../../../app.js';
import { handler, mountRoutes } from '../../../api.js';

const token = 'test-token-0123456789';
const pr = 'gh:github.com/acme/api#7';
const principal: Principal = { id: '01TESTTESTTESTTESTTESTTEST' as Ulid, kind: 'local' };

const posts: ActivityData[] = [];
const written: { pr: string; body: string; ctx: ActionContext }[] = [];
const writes = {
  comment: (ctx: ActionContext, key: PrKey, body: string) => {
    written.push({ pr: key, body, ctx });
    return Promise.resolve({ platformRef: 'ref-1' });
  },
} as unknown as ConnectorWrites;

let app: FastifyInstance;
beforeAll(async () => {
  app = await buildApp({
    token,
    webRoot: '/nonexistent-web-root',
    actions: {
      writes: () => writes,
      recorder: { record: (_w, data) => { posts.push(data); return Promise.resolve({} as ActivityEntry); } },
      principal,
    },
  });
});
afterAll(async () => app.close());

/** A `fetch` that talks to the in-process server, carrying the launch cookie like the browser does. */
const viaApp = (cookie: string | undefined): typeof fetch =>
  (async (url: string, init?: RequestInit) => {
    const res = await app.inject({
      method: (init?.method ?? 'GET') as 'GET' | 'POST',
      url,
      headers: { ...(init?.headers as Record<string, string> | undefined), ...(cookie === undefined ? {} : { cookie }) },
      ...(typeof init?.body === 'string' ? { payload: init.body } : {}),
    });
    return new Response(res.body, { status: res.statusCode });
  }) as typeof fetch;

const signedIn = createApiClient({ fetch: viaApp(`prdash_token_80=${token}`) });
const anonymous = createApiClient({ fetch: viaApp(undefined) });

describe('typed API @AC-F00-4.2', () => {
  it('answers a read route with a body that matches its schema', async () => {
    expect(await signedIn.version()).toEqual({ api: 'v1', app: 'prdash', version: expect.stringMatching(/^\d+\.\d+\.\d+/), dataDir: '', licence: 'MIT', sources: [], engines: [] });
  });

  it('refuses every route without the launch token, so only the UI can ask for an action id @TM-WRITE-PATH', async () => {
    await expect(anonymous.version()).rejects.toMatchObject({ status: 401 });
    await expect(anonymous.intent({ kind: 'comment', pr, surface: 'review-header' })).rejects.toMatchObject({ status: 401 });
    await expect(anonymous.sampleAction({ actionId: 'x', pr, body: 'hi' })).rejects.toMatchObject({ status: 401 });
    expect(written).toEqual([]);
  });

  it('writes once for a click: intent, then the write with its action id @TM-WRITE-PATH', async () => {
    const { actionId, expiresAt } = await signedIn.intent({ kind: 'comment', pr, surface: 'review-header', key: 'c' });
    expect(expiresAt).toBeGreaterThan(Date.now());
    expect(await signedIn.sampleAction({ actionId, pr, body: 'looks good' })).toEqual({ outcome: 'succeeded', platformRef: 'ref-1' });
    expect(written.at(-1)).toMatchObject({ pr, body: 'looks good', ctx: { actionId, surface: 'review-header', key: 'c' } });
    expect(posts.at(-1)).toMatchObject({ kind: 'post', actionId, actionKind: 'comment', result: 'succeeded' });
  });

  it('refuses a second write with the same action id, and an id nobody minted @TM-WRITE-PATH', async () => {
    const { actionId } = await signedIn.intent({ kind: 'comment', pr, surface: 'review-header' });
    await signedIn.sampleAction({ actionId, pr, body: 'once' });
    const before = written.length;
    await expect(signedIn.sampleAction({ actionId, pr, body: 'twice' })).rejects.toMatchObject({ status: 403, code: 'action-id-used' });
    await expect(signedIn.sampleAction({ actionId: '01NEVERMINTED', pr, body: 'x' })).rejects.toMatchObject({ status: 403, code: 'action-id-unknown' });
    expect(written).toHaveLength(before);
  });

  it('refuses an id spent on another PR @TM-WRITE-PATH', async () => {
    const { actionId } = await signedIn.intent({ kind: 'comment', pr, surface: 'review-header' });
    await expect(signedIn.sampleAction({ actionId, pr: 'gh:github.com/acme/api#8', body: 'x' })).rejects.toMatchObject({ code: 'action-id-mismatch' });
  });

  it('asks for the confirmation text on a vote @TM-WRITE-PATH', async () => {
    await expect(signedIn.intent({ kind: 'vote', pr, surface: 'review-header' })).rejects.toMatchObject({ status: 400, code: 'confirmation-required' });
    expect((await signedIn.intent({ kind: 'vote', pr, surface: 'review-header', confirmationText: 'Approve: the author sees it' })).actionId).toBeTruthy();
  });

  it('validates request bodies against the schema: missing, extra and wrongly typed fields are 400', async () => {
    const post = (url: string, payload: unknown) =>
      app.inject({ method: 'POST', url, cookies: { prdash_token_80: token }, headers: { 'content-type': 'application/json' }, payload: JSON.stringify(payload) });
    expect((await post(routes.intent.path, { kind: 'comment', pr })).statusCode).toBe(400);
    expect((await post(routes.intent.path, { kind: 'comment', pr, surface: 's', extra: 1 })).statusCode).toBe(400);
    expect((await post(routes.intent.path, { kind: 'not-a-kind', pr, surface: 's' })).statusCode).toBe(400);
    expect((await post(routes.sampleAction.path, { actionId: 5, pr, body: 'x' })).statusCode).toBe(400);
    const bad = await post(routes.sampleAction.path, { pr, body: 'x' });
    expect(bad.json()).toMatchObject({ error: 'bad-request' });
  });

  it('refuses a reply that does not match its response schema', async () => {
    const bare = Fastify();
    bare.decorateRequest('launchSession', '');
    const wrong: RouteDef = { method: 'GET', path: '/api/v1/wrong', body: undefined, response: Type.Object({ ok: Type.Boolean() }) };
    mountRoutes(bare, [handler(wrong, () => ({ ok: 'yes' }) as never)]);
    const res = await bare.inject({ url: '/api/v1/wrong' });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toMatchObject({ error: 'bad-response' });
  });

  it('has the client reject a reply that does not match the schema the route promises', async () => {
    const lying = createApiClient({ fetch: (async () => new Response(JSON.stringify({ api: 'v2' }), { status: 200 })) as typeof fetch });
    await expect(lying.version()).rejects.toBeInstanceOf(ApiError);
    await expect(lying.version()).rejects.toMatchObject({ code: 'bad-response' });
  });
});

describe('version route: what About shows @AC-F18-6.2', () => {
  it('reports the data folder, the sources and the engines it was composed with, and nothing else', async () => {
    const about = await buildApp({
      token,
      webRoot: '/nonexistent-web-root',
      about: { dataDir: '/data/prdash', sources: [{ id: 'github', secret: 'never-sent' } as { id: string }], engines: [{ id: 'claude-cli' }] },
    });
    const client = createApiClient({
      fetch: (async (url: string) => {
        const res = await about.inject({ url, cookies: { prdash_token_80: token } });
        return new Response(res.body, { status: res.statusCode });
      }) as typeof fetch,
    });
    const v = await client.version();
    expect(v).toMatchObject({ dataDir: '/data/prdash', sources: [{ id: 'github' }], engines: [{ id: 'claude-cli' }], licence: 'MIT' });
    expect(JSON.stringify(v)).not.toContain('never-sent');
    await about.close();
  });
});

describe('a service composed without a write path @AC-F00-4.2', () => {
  it('has no intent or write route @TM-WRITE-PATH', async () => {
    const bare = await buildApp({ token, webRoot: '/nonexistent-web-root' });
    const post = (url: string) => bare.inject({ method: 'POST', url, cookies: { prdash_token_80: token }, headers: { 'content-type': 'application/json' }, payload: '{}' });
    expect((await post(routes.intent.path)).statusCode).toBe(404);
    expect((await post(routes.sampleAction.path)).statusCode).toBe(404);
    expect((await bare.inject({ url: routes.version.path, cookies: { prdash_token_80: token } })).statusCode).toBe(200);
    await bare.close();
  });
});
