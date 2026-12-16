import { describe, expect, it } from 'vitest';
import { RequestLog, authKindOf, createFixedClock } from '../src/index.js';

describe('authKindOf', () => {
  it('names the scheme and nothing else', () => {
    expect(authKindOf(undefined)).toBe('none');
    expect(authKindOf('')).toBe('none');
    expect(authKindOf('Bearer mock-token-abc')).toBe('bearer');
    expect(authKindOf('token mock-token-abc')).toBe('token');
    expect(authKindOf('Basic bW9jazo=')).toBe('basic');
    expect(authKindOf('Negotiate xyz')).toBe('other');
  });
});

describe('request log', () => {
  const log = (): RequestLog => new RequestLog(createFixedClock('2026-03-02T10:00:00Z'));

  it('numbers each request, stamps it with the mock clock and keeps the order', () => {
    const l = log();
    l.record({ method: 'GET', url: '/user/orgs?per_page=100', status: 200, latencyMs: 3, auth: 'bearer', login: 'priya-raman' });
    l.record({ method: 'GET', url: '/orgs/contoso/repos', status: 404, latencyMs: 1, auth: 'bearer' });
    expect(l.list().map((r) => [r.seq, r.at, r.method, r.path, r.query, r.status])).toEqual([
      [1, '2026-03-02T10:00:00.000Z', 'GET', '/user/orgs', 'per_page=100', 200],
      [2, '2026-03-02T10:00:00.000Z', 'GET', '/orgs/contoso/repos', undefined, 404],
    ]);
  });

  it('counts by path prefix and method, for "no request was made for this repo"', () => {
    const l = log();
    for (const url of ['/repos/contoso/web-app/pulls', '/repos/contoso/web-app/pulls/1', '/repos/contoso/jobs/pulls']) {
      l.record({ method: 'GET', url, status: 200, latencyMs: 1, auth: 'bearer' });
    }
    l.record({ method: 'POST', url: '/graphql', status: 200, latencyMs: 1, auth: 'bearer' });
    expect(l.count()).toBe(4);
    expect(l.count({ pathPrefix: '/repos/contoso/web-app/' })).toBe(2);
    expect(l.count({ pathPrefix: '/repos/contoso/archive' })).toBe(0);
    expect(l.count({ method: 'POST' })).toBe(1);
    expect(l.count({ mentions: 'contoso/jobs' })).toBe(1);
  });

  it('keeps a GraphQL query and its variables so a test can see which repo it asked about', () => {
    const l = log();
    l.record({ method: 'POST', url: '/graphql', status: 200, latencyMs: 1, auth: 'bearer', graphql: { query: 'query { search(query: "repo:contoso/jobs is:pr") { issueCount } }', variables: { owner: 'contoso' } } });
    expect(l.list()[0]?.graphql?.query).toContain('repo:contoso/jobs');
    expect(l.count({ mentions: 'contoso/jobs' })).toBe(1);
    expect(l.count({ mentions: 'contoso/web-app' })).toBe(0);
  });

  it('truncates a long query and never stores anything token-shaped', () => {
    const l = log();
    const secret = `ghp_${'a'.repeat(36)}`;
    l.record({ method: 'GET', url: `/x?access_token=${secret}`, status: 200, latencyMs: 1, auth: 'none', graphql: { query: `q ${secret} ${'z'.repeat(9000)}` } });
    const json = JSON.stringify(l.list());
    expect(json).not.toContain(secret);
    expect(l.list()[0]?.graphql?.query.length).toBeLessThanOrEqual(4100);
  });

  it('returns copies, and clear empties it but keeps counting from one', () => {
    const l = log();
    l.record({ method: 'GET', url: '/a', status: 200, latencyMs: 1, auth: 'none' });
    const first = l.list();
    (first[0] as { status: number }).status = 500;
    expect(l.list()[0]?.status).toBe(200);
    l.clear();
    expect(l.list()).toEqual([]);
    l.record({ method: 'GET', url: '/b', status: 200, latencyMs: 1, auth: 'none' });
    expect(l.list()[0]?.seq).toBe(1);
  });
});
