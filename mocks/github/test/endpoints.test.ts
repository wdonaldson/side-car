/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { AUTH, defaultScenarioJson, start } from './helpers.js';

const WEB = '/repos/contoso/web-app';

describe('discovery', () => {
  it('lists the orgs of the authenticated user and their repos', async () => {
    const { get } = await start();
    expect((await get('/user/orgs')).json<{ login: string }[]>().map((o) => o.login)).toEqual(['contoso']);
    const repos = (await get('/orgs/contoso/repos')).json<{ full_name: string; language: string; default_branch: string; private: boolean }[]>();
    expect(repos.map((r) => r.full_name)).toEqual(['contoso/web-app', 'contoso/billing-api', 'contoso/jobs']);
    expect(repos[0]).toMatchObject({ language: 'TypeScript', default_branch: 'main', private: true });
    expect((await get('/orgs/nobody/repos')).status).toBe(404);
  });

  it('lists teams, one team and its members', async () => {
    const { get } = await start();
    const teams = (await get('/orgs/contoso/teams')).json<{ slug: string }[]>();
    expect(teams.map((t) => t.slug)).toEqual(['web', 'billing', 'data', 'platform']);
    expect((await get('/orgs/contoso/teams/billing')).json()).toMatchObject({ slug: 'billing', name: 'Billing' });
    const members = (await get('/orgs/contoso/teams/billing/members')).json<{ login: string }[]>();
    expect(members.map((m) => m.login)).toEqual(['tomas-berg', 'jun-takeda']);
    expect((await get('/orgs/contoso/teams/nope')).status).toBe(404);
  });
});

describe('pull requests', () => {
  it('lists open PRs newest first, with agent authors marked as bots', async () => {
    const { get } = await start();
    const prs = (await get(`${WEB}/pulls`)).json<any[]>();
    expect(prs.map((p) => p.number)).toEqual([103, 102, 101]);
    expect(prs[0].user).toMatchObject({ login: 'autofix-agent[bot]', type: 'Bot' });
    expect(prs[1].draft).toBe(true);
    expect(prs[2]).toMatchObject({
      title: 'Add saved filters to the queue view',
      state: 'open',
      head: { ref: 'feature/saved-filters', repo: { full_name: 'contoso/web-app' } },
      base: { ref: 'main' },
      requested_reviewers: [{ login: 'priya-raman' }],
      requested_teams: [{ slug: 'web' }],
    });
    expect(prs[2].head.sha).toMatch(/^[0-9a-f]{40}$/);
    expect(prs[2].labels).toEqual([expect.objectContaining({ name: 'feature' })]);
  });

  it('filters by state and keeps merged PRs under closed', async () => {
    const { get } = await start();
    const billing = '/repos/contoso/billing-api/pulls';
    expect((await get(billing)).json<any[]>().map((p) => p.number)).toEqual([57]);
    const closed = (await get(`${billing}?state=closed`)).json<any[]>();
    expect(closed.map((p) => p.number)).toEqual([58]);
    expect(closed[0].merged_at).toBeTruthy();
    expect((await get(`${billing}?state=all`)).json<any[]>().map((p) => p.number).sort()).toEqual([57, 58]);
  });

  it('sorts by updated and honours direction', async () => {
    const { get } = await start();
    const asc = (await get(`${WEB}/pulls?sort=updated&direction=asc`)).json<any[]>();
    expect(asc.map((p) => p.number)).toEqual([102, 101, 103]);
  });

  it('gets PR details with counts, mergeability and stacked bases', async () => {
    const { get } = await start();
    const pr = (await get(`${WEB}/pulls/101`)).json<any>();
    expect(pr).toMatchObject({
      number: 101, merged: false, mergeable: true, mergeable_state: 'clean',
      additions: 120, deletions: 9, changed_files: 4, comments: 1, review_comments: 3,
    });
    const conflicted = (await get('/repos/contoso/billing-api/pulls/57')).json<any>();
    expect(conflicted).toMatchObject({ mergeable: false, mergeable_state: 'dirty' });
    const merged = (await get('/repos/contoso/billing-api/pulls/58')).json<any>();
    expect(merged).toMatchObject({ state: 'closed', merged: true });
    const stacked = (await get('/repos/contoso/jobs/pulls/13')).json<any>();
    expect(stacked.base.ref).toBe('feature/retry-backoff');
    expect((await get(`${WEB}/pulls/999`)).status).toBe(404);
    expect((await get('/repos/contoso/nope/pulls/1')).status).toBe(404);
  });

  it('lists files with status, counts and patches', async () => {
    const { get } = await start();
    const files = (await get(`${WEB}/pulls/103/files`)).json<any[]>();
    expect(files.map((f) => f.filename)).toEqual(['package.json', 'package-lock.json', 'scripts/postinstall.js']);
    expect(files[2]).toMatchObject({ status: 'added', additions: 18, deletions: 0, changes: 18 });
    expect(files[0].patch).toContain('eslint');
    expect(files[1].patch).toBeUndefined();
  });

  it('lists reviews', async () => {
    const { get } = await start();
    const reviews = (await get(`${WEB}/pulls/101/reviews`)).json<any[]>();
    expect(reviews).toHaveLength(1);
    expect(reviews[0]).toMatchObject({ id: 9001, state: 'CHANGES_REQUESTED', user: { login: 'priya-raman' }, submitted_at: '2026-02-27T14:05:00Z' });
    expect(reviews[0].commit_id).toMatch(/^[0-9a-f]{40}$/);
  });

  it('lists review comments with replies and review ids', async () => {
    const { get } = await start();
    const cs = (await get(`${WEB}/pulls/101/comments`)).json<any[]>();
    expect(cs.map((c) => c.id)).toEqual([7001, 7002, 7003]);
    expect(cs[0]).toMatchObject({ path: 'src/queue/filters.ts', line: 4, pull_request_review_id: 9001, user: { login: 'priya-raman' } });
    expect(cs[1]).toMatchObject({ in_reply_to_id: 7001 });
    expect(cs[0].in_reply_to_id).toBeUndefined();
  });

  it('lists issue comments', async () => {
    const { get } = await start();
    const cs = (await get(`${WEB}/issues/101/comments`)).json<any[]>();
    expect(cs).toHaveLength(1);
    expect(cs[0]).toMatchObject({ id: 8001, user: { login: 'jun-takeda' } });
    expect((await get(`${WEB}/issues/102/comments`)).json()).toEqual([]);
  });

  it('lists requested reviewers as users and teams', async () => {
    const { get } = await start();
    const r = (await get(`${WEB}/pulls/101/requested_reviewers`)).json<{ users: any[]; teams: any[] }>();
    expect(r.users.map((u) => u.login)).toEqual(['priya-raman']);
    expect(r.teams.map((t) => t.slug)).toEqual(['web']);
  });
});

describe('check runs', () => {
  it('lists check runs for the PR head sha', async () => {
    const { get } = await start();
    const sha = (await get(`${WEB}/pulls/101`)).json<any>().head.sha;
    const res = (await get(`${WEB}/commits/${sha}/check-runs`)).json<any>();
    expect(res.total_count).toBe(3);
    expect(res.check_runs.map((c: any) => [c.name, c.status, c.conclusion])).toEqual([
      ['build', 'completed', 'success'], ['lint', 'completed', 'success'], ['e2e', 'completed', 'failure'],
    ]);
    expect(res.check_runs[0]).toMatchObject({ head_sha: sha, app: { slug: 'github-actions' } });
    const running = (await get(`${WEB}/commits/${(await get(`${WEB}/pulls/102`)).json<any>().head.sha}/check-runs`)).json<any>();
    expect(running.check_runs[0]).toMatchObject({ status: 'in_progress', conclusion: null });
  });

  it('returns an empty list for a sha with no checks, and resolves a branch name', async () => {
    const { get } = await start();
    expect((await get(`${WEB}/commits/${'0'.repeat(40)}/check-runs`)).json()).toEqual({ total_count: 0, check_runs: [] });
    expect((await get(`${WEB}/commits/feature/saved-filters/check-runs`)).json<any>().total_count).toBe(3);
  });
});

describe('repository contents', () => {
  it('serves CODEOWNERS as a base64 file object', async () => {
    const { get } = await start();
    const f = (await get(`${WEB}/contents/.github/CODEOWNERS`)).json<any>();
    expect(f).toMatchObject({ type: 'file', name: 'CODEOWNERS', path: '.github/CODEOWNERS', encoding: 'base64' });
    expect(Buffer.from(f.content, 'base64').toString('utf8')).toContain('@contoso/billing');
    const root = (await get('/repos/contoso/billing-api/contents/CODEOWNERS')).json<any>();
    expect(Buffer.from(root.content, 'base64').toString('utf8')).toContain('/infra/');
  });

  it('serves raw text when asked, and accepts a ref', async () => {
    const { get } = await start();
    const raw = await get(`${WEB}/contents/.github/CODEOWNERS?ref=main`, { accept: 'application/vnd.github.raw+json' });
    expect(raw.status).toBe(200);
    expect(raw.body).toMatch(/^# Owners\n/);
    expect(String(raw.headers['content-type'])).toContain('text/plain');
  });

  it('answers 404 where CODEOWNERS is not', async () => {
    const { get } = await start();
    expect((await get(`${WEB}/contents/CODEOWNERS`)).status).toBe(404);
    expect((await get(`${WEB}/contents/docs/CODEOWNERS`)).json()).toMatchObject({ message: 'Not Found' });
  });
});

describe('GraphQL review threads', () => {
  const QUERY = `query ReviewThreads($owner: String!, $name: String!, $number: Int!, $first: Int, $after: String) {
    repository(owner: $owner, name: $name) { pullRequest(number: $number) {
      reviewThreads(first: $first, after: $after) { pageInfo { hasNextPage endCursor } nodes { id isResolved comments(first: 50) { nodes { databaseId body } } } } } } }`;
  const post = async (mock: Awaited<ReturnType<typeof start>>['mock'], url: string, body: unknown) =>
    mock.app.inject({ method: 'POST', url, headers: AUTH, payload: body as object });

  it('answers the review threads query at /graphql and /api/graphql', async () => {
    const { mock } = await start();
    for (const url of ['/graphql', '/api/graphql']) {
      const res = await post(mock, url, { query: QUERY, variables: { owner: 'contoso', name: 'web-app', number: 101, first: 10 } });
      expect(res.statusCode).toBe(200);
      const t = res.json().data.repository.pullRequest.reviewThreads;
      expect(t.pageInfo).toEqual({ hasNextPage: false, endCursor: expect.any(String) });
      expect(t.nodes).toHaveLength(2);
      expect(t.nodes[0]).toMatchObject({ isResolved: false, path: 'src/queue/filters.ts', line: 4 });
      expect(t.nodes[0].comments.nodes.map((c: any) => c.databaseId)).toEqual([7001, 7002]);
      expect(t.nodes[1]).toMatchObject({ isResolved: true });
    }
  });

  it('pages threads with first and after', async () => {
    const { mock } = await start();
    const v = { owner: 'contoso', name: 'web-app', number: 101, first: 1 };
    const one = (await post(mock, '/graphql', { query: QUERY, variables: v })).json().data.repository.pullRequest.reviewThreads;
    expect(one.nodes).toHaveLength(1);
    expect(one.pageInfo.hasNextPage).toBe(true);
    const two = (await post(mock, '/graphql', { query: QUERY, variables: { ...v, after: one.pageInfo.endCursor } })).json().data.repository.pullRequest.reviewThreads;
    expect(two.nodes).toHaveLength(1);
    expect(two.pageInfo.hasNextPage).toBe(false);
    expect(two.nodes[0].id).not.toBe(one.nodes[0].id);
  });

  it('gives a thread\'s comments 100 at a time, and the rest through node(id:)', async () => {
    const scenario = JSON.parse(JSON.stringify(defaultScenarioJson())) as any;
    const pr = scenario.repos.find((r: any) => r.name === 'web-app').prs.find((p: any) => p.number === 101);
    pr.reviewComments.push({ id: 90_000, user: 'jun-takeda', body: 'start', path: 'a.ts', line: 1, createdAt: '2026-03-01T10:00:00Z' });
    for (let i = 1; i < 230; i++) pr.reviewComments.push({ id: 90_000 + i, user: 'jun-takeda', body: `r${i}`, path: 'a.ts', line: 1, createdAt: '2026-03-01T10:00:00Z', replyTo: 90_000 + i - 1 });
    const { mock } = await start({ scenario });
    const q = `query T($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { reviewThreads(first: 50) { nodes { id comments(first: 100) { totalCount pageInfo { hasNextPage endCursor } nodes { databaseId } } } } } } }`;
    const threads = (await post(mock, '/graphql', { query: q, variables: { owner: 'contoso', name: 'web-app', number: 101 } })).json().data.repository.pullRequest.reviewThreads.nodes;
    const long = threads.find((t: any) => t.comments.totalCount === 230);
    expect(long.comments.nodes).toHaveLength(100);
    expect(long.comments.pageInfo.hasNextPage).toBe(true);
    const more = `query C($id: ID!, $after: String) { rateLimit { cost } node(id: $id) { ... on PullRequestReviewThread { comments(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { databaseId } } } } }`;
    const two = (await post(mock, '/graphql', { query: more, variables: { id: long.id, after: long.comments.pageInfo.endCursor } })).json().data;
    expect(two.node.comments.nodes.map((c: any) => c.databaseId)).toEqual(Array.from({ length: 100 }, (_, i) => 90_100 + i));
    expect(two.rateLimit.cost).toBe(1);
    const three = (await post(mock, '/graphql', { query: more, variables: { id: long.id, after: two.node.comments.pageInfo.endCursor } })).json().data;
    expect(three.node.comments.nodes).toHaveLength(30);
    expect(three.node.comments.pageInfo.hasNextPage).toBe(false);
    const none = await post(mock, '/graphql', { query: more, variables: { id: 'PRRT_1' } });
    expect(none.json().errors[0]).toMatchObject({ type: 'NOT_FOUND' });
  });

  it('reports a missing repository or PR as a GraphQL NOT_FOUND error', async () => {
    const { mock } = await start();
    const res = await post(mock, '/graphql', { query: QUERY, variables: { owner: 'contoso', name: 'web-app', number: 999 } });
    expect(res.statusCode).toBe(200);
    expect(res.json().errors[0]).toMatchObject({ type: 'NOT_FOUND' });
  });

  it('answers 501 naming any valid operation it does not implement', async () => {
    const { mock } = await start();
    // Valid against the schema the mock knows, but not one it answers: a loud 501, not an empty answer.
    const named = await post(mock, '/graphql', { query: 'query RateOnly { rateLimit { cost } }', variables: {} });
    expect(named.statusCode).toBe(501);
    expect(named.json().errors[0].message).toContain('RateOnly');
    const anon = await post(mock, '/api/graphql', { query: '{ rateLimit { cost } }' });
    expect(anon.statusCode).toBe(501);
    expect(anon.json().errors[0].message).toMatch(/anonymous/i);
  });

  it('refuses a query outside the schema the mock knows as github.com refuses an invalid one: 200, errors, no data', async () => {
    const { mock } = await start();
    const res = await post(mock, '/graphql', { query: 'mutation ResolveThread($id: ID!) { addStar(input: {starrableId: $id}) { starrable { id } } }', variables: {} });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toBeUndefined();
    expect(res.json().errors[0].message).toContain('addStar');
    const viewer = await post(mock, '/api/graphql', { query: '{ viewer { login } }' });
    expect(viewer.statusCode).toBe(200);
    expect(viewer.json().errors[0].message).toContain('viewer');
  });

  it('requires credentials', async () => {
    const { mock } = await start();
    const res = await mock.app.inject({ method: 'POST', url: '/graphql', payload: { query: QUERY } });
    expect(res.statusCode).toBe(401);
  });
});
