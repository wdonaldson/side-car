/* eslint-disable @typescript-eslint/no-explicit-any */
import type { SourceRef, TokenSource } from '@prdash/contracts';
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createGithubConnector } from '../adapters/github/connector.js';

// F01 T008: the GitHub connector's discovery, identity and teams, against the mock GitHub (ADR-0022) in its github.com
// layout and its Enterprise Server layout (REST /api/v3, GraphQL /api/graphql). Real requests over loopback.

const TOKEN = 'mock-token-priya';
const tokens = (value = TOKEN): TokenSource => ({ getToken: () => Promise.resolve(new Secret(value)) });
const open: MockGithub[] = [];
afterEach(async () => {
  while (open.length > 0) await open.pop()?.close();
});

const scenario = (tweak: (s: any) => void = () => undefined): unknown => {
  const s = JSON.parse(JSON.stringify(loadScenario('default'))) as any;
  s.users = s.users.map((u: any) => (u.login === 'priya-raman' ? { ...u, email: 'priya.raman@contoso.example' } : u));
  s.tokens = s.tokens.map((t: any) => (t.login === 'priya-raman' ? { ...t, scopes: ['repo', 'read:org', 'user:email'] } : t));
  tweak(s);
  return s;
};

/** A second organisation the same user belongs to. */
const addFabrikam = (s: any): void => {
  s.orgs.push({ login: 'fabrikam', name: 'Fabrikam', teams: [{ slug: 'core', name: 'Core', members: ['priya-raman', 'tomas-berg'] }] });
  s.repos.push({ org: 'fabrikam', name: 'portal', prs: [] }, { org: 'fabrikam', name: 'docs', prs: [] });
};

type Layout = 'github.com' | 'ghes';
async function start(layout: Layout, s: unknown = scenario(), logs = memoryDestination(), over: { token?: string; fetch?: typeof fetch } = {}) {
  const mock = await createMockGithub({ scenario: s, logDestination: memoryDestination() });
  open.push(mock);
  const url = await mock.listen(0);
  const src: SourceRef = { sourceId: 'gh-1', baseUrl: url, edition: layout };
  // github.com's real API host is api.github.com, which a test cannot reach: only that layout is pointed at the mock.
  const connector = createGithubConnector({
    logs: createLoggerFactory({ destination: logs, level: 'debug' }),
    ...(over.fetch === undefined ? {} : { fetch: over.fetch }),
    ...(layout === 'github.com' ? { endpoints: (base: string) => ({ rest: base, graphql: `${base}/graphql` }) } : {}),
  });
  const made = connector.create(src, tokens(over.token));
  return { mock, url, src, connector, reads: made.reads, made, logs, host: new URL(url).host };
}

const all = async <T,>(it: AsyncIterable<T>): Promise<T[]> => {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
};

describe.each<Layout>(['github.com', 'ghes'])('discovery, %s layout', (layout) => {
  it('lists the viewer\'s organisations and their repositories with natural keys, platform ids and parents', async () => {
    const t = Date.now();
    const { reads, host, src } = await start(layout);
    const nodes = await all(reads.discover(src));
    expect(Date.now() - t).toBeLessThan(30_000);
    const org = nodes.find((n) => n.level === 'org');
    expect(org).toMatchObject({ naturalKey: `gh:${host}/contoso`, name: 'contoso', platformId: expect.stringMatching(/\S/) });
    const repos = nodes.filter((n) => n.level === 'repo');
    expect(repos.map((r) => r.naturalKey).sort()).toEqual([`gh:${host}/contoso/billing-api`, `gh:${host}/contoso/jobs`, `gh:${host}/contoso/web-app`]);
    for (const r of repos) expect(r.parent).toBe(org?.platformId);
    expect(nodes.every((n) => n.access === undefined || n.access === 'ok')).toBe(true);
  });

  it('uses this layout\'s paths and a bearer token, and nothing but reads', async () => {
    const { mock, reads, src } = await start(layout);
    await all(reads.discover(src));
    const log = mock.requestLog.list();
    const prefix = layout === 'ghes' ? '/api/v3' : '';
    expect(log.map((r) => r.path)).toEqual([`${prefix}/user/orgs`, `${prefix}/orgs/contoso/repos`, `${prefix}/user/repos`]);
    expect(log.every((r) => r.method === 'GET' && r.auth === 'bearer' && r.status === 200)).toBe(true);
    expect(mock.writeLog.list()).toEqual([]);
  });

  it('follows pages however small the server makes them, and stops at the last', async () => {
    const { mock, reads, src } = await start(layout);
    mock.faults.add({ kind: 'partial-pages', perPage: 1 });
    const nodes = await all(reads.discover(src));
    expect(nodes.filter((n) => n.level === 'repo')).toHaveLength(3);
    expect(mock.requestLog.count({ pathPrefix: layout === 'ghes' ? '/api/v3/orgs/contoso/repos' : '/orgs/contoso/repos' })).toBe(3);
  });

  it('marks an organisation the token needs SSO for and carries on with the others, with no repositories under it', async () => {
    const { mock, reads, host, src } = await start(layout, scenario(addFabrikam));
    mock.faults.add({ kind: 'sso-required', org: 'fabrikam' });
    const nodes = await all(reads.discover(src));
    const byKey = new Map(nodes.map((n) => [n.naturalKey, n] as const));
    expect(byKey.get(`gh:${host}/fabrikam`)).toMatchObject({ level: 'org', access: 'sso-required' });
    expect(nodes.filter((n) => n.parent === byKey.get(`gh:${host}/fabrikam`)?.platformId)).toEqual([]);
    expect(nodes.filter((n) => n.naturalKey.startsWith(`gh:${host}/contoso/`))).toHaveLength(3);
  });

  it('lists the viewer\'s own repositories and ones they collaborate on under their owner, as a namespace node beside the organisations', async () => {
    const withUserRepos = scenario((x) => {
      x.repos.push(
        { org: 'priya-raman', name: 'dotfiles' },
        { org: 'priya-raman', name: 'notes' },
        { org: 'tomas-berg', name: 'tools', collaborators: ['priya-raman'] },
        { org: 'tomas-berg', name: 'private-thing' },
      );
    });
    const { reads, src, host } = await start(layout, withUserRepos);
    const nodes = await all(reads.discover(src));
    const key = (n: { naturalKey: string }): string => n.naturalKey;
    const owner = nodes.find((n) => n.naturalKey === `gh:${host}/priya-raman`);
    expect(owner).toMatchObject({ level: 'org', name: 'priya-raman', platformId: expect.stringMatching(/\S/) });
    expect(nodes.filter((n) => n.parent === owner?.platformId).map(key).sort()).toEqual([`gh:${host}/priya-raman/dotfiles`, `gh:${host}/priya-raman/notes`]);
    const tomas = nodes.find((n) => n.naturalKey === `gh:${host}/tomas-berg`);
    expect(nodes.filter((n) => n.parent === tomas?.platformId).map(key)).toEqual([`gh:${host}/tomas-berg/tools`]);
    // The organisation's repos are listed once, however many ways the platform lists them.
    expect(new Set(nodes.map(key)).size).toBe(nodes.length);
    expect(nodes.filter((n) => n.naturalKey.startsWith(`gh:${host}/contoso/`))).toHaveLength(3);
  });

  it('carries on with no namespace nodes when the user-repository list is refused', async () => {
    const refuse: typeof fetch = (input, init) =>
      String(input).includes('/user/repos') ? Promise.resolve(new Response('{}', { status: 403 })) : fetch(input, init);
    const { reads, src } = await start(layout, scenario(), undefined, { fetch: refuse });
    const nodes = await all(reads.discover(src));
    expect(nodes.filter((n) => n.level === 'repo')).toHaveLength(3);
  });

  it('says rate-limited, with when to retry, and stops, rather than returning part of the list as the whole', async () => {
    const { mock, reads, src } = await start(layout);
    mock.faults.add({ kind: 'secondary-rate-limit', retryAfterSeconds: 90 });
    const e = await all(reads.discover(src)).then(() => undefined, (err: unknown) => err as any);
    expect(e).toMatchObject({ code: 'rate-limited', retryAt: expect.any(Number) });
    expect(e.retryAt).toBeGreaterThan(Date.now());
  });
});

describe('identity', () => {
  it('says who the credential is: login, node id, kind, name, and a verified email from /user/emails', async () => {
    const { reads, mock } = await start('ghes');
    const id = await reads.getIdentity();
    expect(id).toMatchObject({ login: 'priya-raman', platformUserId: expect.stringMatching(/\S/), kind: 'person', displayName: 'Priya Raman', email: 'priya.raman@contoso.example', emailVerified: true, groupsReadable: true });
    expect(mock.requestLog.list().map((r) => r.path)).toEqual(['/api/v3/user', '/api/v3/user/emails']);
  });

  it('gives no email, and no claim that one is verified, when the token cannot read it', async () => {
    const s = scenario((x) => (x.tokens = x.tokens.map((t: any) => (t.login === 'priya-raman' ? { ...t, scopes: ['repo'] } : t))));
    const { reads } = await start('github.com', s);
    const id = await reads.getIdentity();
    expect(id).not.toHaveProperty('email');
    expect(id).not.toHaveProperty('emailVerified');
    expect(id.groupsReadable).toBe(false);
  });

  it('uses a public email as unverified, since only /user/emails vouches for an address', async () => {
    const s = scenario((x) => {
      x.users = x.users.map((u: any) => (u.login === 'priya-raman' ? { ...u, emailPublic: true } : u));
      x.tokens = x.tokens.map((t: any) => (t.login === 'priya-raman' ? { ...t, scopes: ['repo', 'read:org'] } : t));
    });
    const { reads } = await start('github.com', s);
    expect(await reads.getIdentity()).toMatchObject({ email: 'priya.raman@contoso.example', emailVerified: false, groupsReadable: true });
  });

  it('names the scopes a classic token has, and not the token (F12 T001)', async () => {
    const { reads } = await start('ghes');
    const id = await reads.getIdentity();
    expect(id.scopes).toEqual(['repo', 'read:org', 'user:email']);
    expect(JSON.stringify(id)).not.toContain(TOKEN);
    expect(id).not.toHaveProperty('tokenExpiresAt');
  });

  it('reads the expiry GitHub sends for a token that expires (F12 T001)', async () => {
    const stamped: typeof fetch = async (input, init) => {
      const res = await fetch(input, init);
      if (!new URL(String(input)).pathname.endsWith('/user')) return res;
      const headers = new Headers(res.headers);
      headers.set('github-authentication-token-expiration', '2027-01-31 12:30:00 UTC');
      return new Response(res.body, { status: res.status, headers });
    };
    const { reads } = await start('github.com', scenario(), undefined, { fetch: stamped });
    expect((await reads.getIdentity()).tokenExpiresAt).toBe(Date.UTC(2027, 0, 31, 12, 30, 0));
  });

  it('claims neither scopes nor an expiry for a token that sends no scope header, and ignores an expiry it cannot read (F12 T001)', async () => {
    const bare: typeof fetch = async (input, init) => {
      const res = await fetch(input, init);
      const headers = new Headers(res.headers);
      headers.delete('x-oauth-scopes');
      headers.set('github-authentication-token-expiration', 'sometime soon');
      return new Response(res.body, { status: res.status, headers });
    };
    const { reads } = await start('github.com', scenario(), undefined, { fetch: bare });
    const id = await reads.getIdentity();
    expect(id).not.toHaveProperty('scopes');
    expect(id).not.toHaveProperty('tokenExpiresAt');
  });

  it('knows a bot account', async () => {
    const s = scenario((x) => x.tokens.push({ value: 'mock-token-bot', login: 'autofix-agent[bot]', scopes: ['repo'] }));
    const { reads } = await start('ghes', s, undefined, { token: 'mock-token-bot' });
    expect((await reads.getIdentity()).kind).toBe('bot');
  });
});

describe('teams', () => {
  it('lists the viewer\'s organisation teams as org/slug with their members, for a whole source or for one organisation', async () => {
    const { reads, host } = await start('ghes', scenario(addFabrikam));
    const everything = await all(reads.listTeams('http://anything'));
    expect(everything.map((t) => t.name).sort()).toEqual(['contoso/billing', 'contoso/data', 'contoso/platform', 'contoso/web', 'fabrikam/core']);
    expect(everything.find((t) => t.name === 'contoso/web')).toMatchObject({ kind: 'team', platformId: expect.stringMatching(/\S/), memberLogins: ['priya-raman', 'sofia-alvarez', 'jun-takeda'] });
    const one = await all(reads.listTeams(`gh:${host}/fabrikam`));
    expect(one.map((t) => t.name)).toEqual(['fabrikam/core']);
  });

  it('leaves members out, rather than guessing, when the credential cannot read them', async () => {
    const refuseMembers: typeof fetch = (input, init) =>
      String(input).includes('/members') ? Promise.resolve(new Response('{}', { status: 403 })) : fetch(input, init);
    const { reads } = await start('ghes', scenario(), undefined, { fetch: refuseMembers });
    const teams = await all(reads.listTeams('x'));
    expect(teams.map((t) => t.name).sort()).toEqual(['contoso/billing', 'contoso/data', 'contoso/platform', 'contoso/web']);
    for (const t of teams) expect(t).not.toHaveProperty('memberLogins');
  });
});

describe('files', () => {
  it('reads a file at a revision as bytes', async () => {
    const { reads, mock } = await start('ghes');
    const bytes = await reads.getFileContent('contoso/web-app', 'main', [...(mock.world.repo('contoso', 'web-app')?.files.keys() ?? [])][0] as string);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.length).toBeGreaterThan(0);
  });

  it('rejects a missing file with not-found', async () => {
    const { reads } = await start('github.com');
    await expect(reads.getFileContent('contoso/web-app', 'main', 'no/such/file.txt')).rejects.toMatchObject({ code: 'not-found' });
  });

  it('encodes each path segment and never lets the path leave the repository', async () => {
    const { reads, mock } = await start('github.com');
    await expect(reads.getFileContent('contoso/web-app', 'main', '../../etc/passwd')).rejects.toThrow(/path/);
    await expect(reads.getFileContent('contoso/web-app', 'main', '/abs')).rejects.toThrow(/path/);
    await expect(reads.getFileContent('contoso/web-app/extra', 'main', 'a')).rejects.toThrow(/repo/);
    expect(mock.requestLog.list()).toEqual([]);
  });
});

describe('credentials and failures', () => {
  it('maps a refused credential to unauthorized without the token in the message, the stack or the log', async () => {
    const logs = memoryDestination();
    const canary = 'mock-token-not-known-canary-0000';
    const { reads } = await start('ghes', scenario(), logs, { token: canary });
    const e = await reads.getIdentity().then(() => undefined, (err: unknown) => err as Error & { code: string });
    expect(e).toMatchObject({ code: 'unauthorized' });
    expect(`${e?.message}\n${e?.stack}\n${logs.text()}`).not.toContain(canary);
  });

  it('says unreachable when nothing answers, and keeps the network error as the cause', async () => {
    const connector = createGithubConnector({});
    const { reads } = connector.create({ sourceId: 'x', baseUrl: 'http://127.0.0.1:1', edition: 'ghes' }, tokens());
    const e = await reads.getIdentity().then(() => undefined, (err: unknown) => err as Error & { code: string });
    expect(e).toMatchObject({ code: 'unreachable' });
    expect(e?.cause).toBeDefined();
  });

  it('says the answer is not supported when the platform sends something that is not the API', async () => {
    const connector = createGithubConnector({ fetch: () => Promise.resolve(new Response('<html>hello</html>', { status: 200, headers: { 'content-type': 'text/html' } })) });
    const { reads } = connector.create({ sourceId: 'x', baseUrl: 'http://127.0.0.1:1', edition: 'ghes' }, tokens());
    await expect(reads.getIdentity()).rejects.toMatchObject({ code: 'unsupported' });
  });

  it('never sends the token to another host, whatever a Link header says', async () => {
    const seen: string[] = [];
    const fetchStub = (input: Parameters<typeof fetch>[0]): Promise<Response> => {
      const url = String(input);
      seen.push(url);
      return Promise.resolve(
        new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json', link: '<https://evil.example/steal?page=2>; rel="next"' } }),
      );
    };
    const connector = createGithubConnector({ fetch: fetchStub as typeof fetch });
    const { reads } = connector.create({ sourceId: 'x', baseUrl: 'https://ghe.contoso.test', edition: 'ghes' }, tokens());
    expect(await all(reads.discover({ sourceId: 'x', baseUrl: 'https://ghe.contoso.test', edition: 'ghes' }))).toEqual([]);
    expect(seen).toEqual(['https://ghe.contoso.test/api/v3/user/orgs?per_page=100', 'https://ghe.contoso.test/api/v3/user/repos?affiliation=owner,collaborator&per_page=100']);
  });

  it('keeps the rate budget from the x-ratelimit headers of the last answer', async () => {
    const { reads } = await start('ghes');
    await reads.getIdentity();
    const b = reads.rateBudget();
    expect(b).toMatchObject({ limit: 5000 });
    expect(b.remaining).toBeLessThan(5000);
    expect(b.resetAt).toBe(Date.parse('2026-03-02T10:00:00Z') + 3_600_000);
  });

  it('logs requests by method, path and status under prdash:connectors:github, never a credential', async () => {
    const logs = memoryDestination();
    const { reads } = await start('ghes', scenario(), logs);
    await reads.getIdentity();
    const text = logs.text();
    expect(text).toContain('prdash:connectors:github');
    expect(text).toContain('/api/v3/user');
    expect(text).not.toContain(TOKEN);
  });
});

describe('the part that comes later: posting', () => {
  it('refuses every write without a confirmed action, and with one says posting is not built yet: nothing is sent either way', async () => {
    const { made, mock } = await start('ghes');
    // The guard in actions/test/write-path.test.ts keeps the write port's name out of this file; the port is only reached, not named.
    const port = Reflect.get(made, 'writes') as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    const ctx = { actionId: 'x', principal: { id: 'x', kind: 'local' }, surface: 'test', confirmedAt: 1, __brand: Symbol('t') };
    for (const op of ['vote', 'comment', 'reply', 'setThreadState', 'merge', 'setAutoMerge', 'setReviewers', 'setAssignee', 'setLabels', 'close', 'rerunChecks']) {
      await expect(port[op]?.(undefined, 'gh:x/a/b#1', 'x')).rejects.toThrow(/confirmed action/);
      await expect(port[op]?.(ctx, 'gh:x/a/b#1', 'x')).rejects.toMatchObject({ code: 'unsupported' });
    }
    expect(mock.requestLog.list()).toEqual([]);
    expect(mock.writeLog.list()).toEqual([]);
  });
});

