import { afterEach, describe, expect, it } from 'vitest';
import { ScenarioError, createMockGithub } from '../src/index.js';
import { TOKEN, defaultScenarioJson, start } from './helpers.js';

const open: { close(): Promise<void> }[] = [];
afterEach(async () => {
  while (open.length > 0) await open.pop()?.close();
});

describe('server', () => {
  it('refuses to start from an invalid scenario', async () => {
    const bad = defaultScenarioJson() as { tokens: { value: string }[] };
    bad.tokens = [{ value: 'ghp_not-a-mock' }];
    await expect(createMockGithub({ scenario: bad })).rejects.toBeInstanceOf(ScenarioError);
  });

  it('listens on loopback and serves real HTTP, with Link headers a client can follow', async () => {
    const { mock } = await start();
    open.push(mock);
    const base = await mock.listen(0);
    expect(base).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const headers = { authorization: `Bearer ${TOKEN}` };
    const first = await fetch(`${base}/repos/contoso/web-app/pulls?per_page=2`, { headers });
    expect(first.status).toBe(200);
    const next = /<([^>]+)>; rel="next"/.exec(first.headers.get('link') ?? '')?.[1];
    expect(next).toMatch(new RegExp(`^${base}/`));
    const second = await fetch(next ?? '', { headers });
    expect(((await second.json()) as { number: number }[]).map((p) => p.number)).toEqual([101]);
  });

  it('logs the listening event under the mock namespace', async () => {
    const s = await start();
    open.push(s.mock);
    await s.mock.listen(0);
    expect(s.logs.entries().find((e) => e['evt'] === 'mock.github.listening')).toMatchObject({ ns: 'prdash:mocks:github' });
  });

  it('answers /__mock/health without a token, and a fault does not touch it', async () => {
    const s = await start();
    s.mock.faults.add({ kind: 'server-error', status: 503 });
    const res = await s.mock.app.inject({ method: 'GET', url: '/__mock/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, mock: 'github', scenario: 'default' });
  });
});

describe('listen options (github)', () => {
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
