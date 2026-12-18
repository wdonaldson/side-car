import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';

const token = 'test-token-0123456789';
let app: FastifyInstance;

beforeAll(async () => {
  const webRoot = mkdtempSync(join(tmpdir(), 'prdash-web-'));
  writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>PR Review Dash</title>');
  app = await buildApp({ token, webRoot });
});
afterAll(async () => app.close());

describe('local service', () => {
  it('refuses a request without the launch token', async () => {
    const res = await app.inject({ url: '/' });
    expect(res.statusCode).toBe(401);
  });

  it('refuses a wrong token', async () => {
    const res = await app.inject({ url: '/?token=nope' });
    expect(res.statusCode).toBe(401);
  });

  it('serves the shell with the token and sets the cookie', async () => {
    const res = await app.inject({ url: `/?token=${token}` });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('PR Review Dash');
    expect(String(res.headers['set-cookie'])).toContain('HttpOnly');
  });

  it('accepts the cookie on later requests', async () => {
    const res = await app.inject({ url: '/api/health', cookies: { prdash_token_80: token } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
  });
});
