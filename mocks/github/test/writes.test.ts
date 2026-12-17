/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import type { MockGithub } from '../src/index.js';
import { AUTH, start } from './helpers.js';

const TOMAS = { authorization: 'Bearer mock-token-tomas' };
const WEB = '/repos/contoso/web-app';

const send = async (mock: MockGithub, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown, headers: Record<string, string> = AUTH) => {
  const res = await mock.app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: payload as object }) });
  return { status: res.statusCode, json: <T = any>() => res.json() as T, headers: res.headers };
};

describe('comments', () => {
  it('posts a PR comment and reads it back, as the token owner', async () => {
    const { mock, get } = await start();
    const res = await send(mock, 'POST', `${WEB}/issues/101/comments`, { body: 'Looks good to me.' });
    expect(res.status).toBe(201);
    expect(res.json().user.login).toBe('priya-raman');
    const all = (await get(`${WEB}/issues/101/comments`)).json<any[]>();
    expect(all.at(-1)).toMatchObject({ body: 'Looks good to me.', user: { login: 'priya-raman' } });
    expect((await get(`${WEB}/pulls/101`)).json<any>().comments).toBe(all.length);
  });

  it('starts a review thread on a changed file, in a one-comment review', async () => {
    const { mock, get } = await start();
    const res = await send(mock, 'POST', `${WEB}/pulls/101/comments`, { body: 'Name this better.', path: 'src/queue/filters.ts', line: 9, commit_id: 'x' });
    expect(res.status).toBe(201);
    const c = res.json<any>();
    expect(c).toMatchObject({ path: 'src/queue/filters.ts', line: 9, pull_request_review_id: expect.any(Number) });
    const reviews = (await get(`${WEB}/pulls/101/reviews`)).json<any[]>();
    expect(reviews.at(-1)).toMatchObject({ id: c.pull_request_review_id, state: 'COMMENTED', user: { login: 'priya-raman' } });
    expect((await get(`${WEB}/pulls/101/comments`)).json<any[]>().map((x) => x.id)).toContain(c.id);
  });

  it('replies in a thread, by in_reply_to and by the replies endpoint; a reply to a reply joins the thread', async () => {
    const { mock, get } = await start();
    const a = await send(mock, 'POST', `${WEB}/pulls/101/comments`, { body: 'Reply A', in_reply_to: 7001 });
    expect(a.status).toBe(201);
    expect(a.json()).toMatchObject({ in_reply_to_id: 7001, path: 'src/queue/filters.ts', line: 4 });
    const b = await send(mock, 'POST', `${WEB}/pulls/101/comments/7002/replies`, { body: 'Reply B' });
    expect(b.json().in_reply_to_id).toBe(7001);
    const threads = await send(mock, 'POST', '/graphql', { query: 'query T($owner:String!,$name:String!,$number:Int!){ repository(owner:$owner,name:$name){ pullRequest(number:$number){ reviewThreads(first:50){ nodes{ id comments{ totalCount } } } } } }', variables: { owner: 'contoso', name: 'web-app', number: 101 } });
    expect(threads.json().data.repository.pullRequest.reviewThreads.nodes.find((n: any) => n.id === 'PRRT_7001').comments.totalCount).toBe(4);
    expect((await get(`${WEB}/pulls/101/comments`)).json<any[]>().length).toBeGreaterThanOrEqual(5);
  });

  it('rejects what GitHub would: no body, a file the PR does not change, a reply to nothing', async () => {
    const { mock } = await start();
    expect((await send(mock, 'POST', `${WEB}/issues/101/comments`, {})).status).toBe(422);
    expect((await send(mock, 'POST', `${WEB}/pulls/101/comments`, { body: 'x', path: 'nope.ts', line: 1 })).status).toBe(422);
    expect((await send(mock, 'POST', `${WEB}/pulls/101/comments`, { body: 'x', in_reply_to: 424242 })).status).toBe(422);
    expect((await send(mock, 'POST', `${WEB}/pulls/101/comments/424242/replies`, { body: 'x' })).status).toBe(404);
    expect((await send(mock, 'POST', `${WEB}/issues/999/comments`, { body: 'x' })).status).toBe(404);
  });
});

describe('resolving threads (GraphQL)', () => {
  const MUTATION = 'mutation R($threadId: ID!) { resolveReviewThread(input: {threadId: $threadId}) { thread { id isResolved } } }';
  const UNRESOLVE = 'mutation U($threadId: ID!) { unresolveReviewThread(input: {threadId: $threadId}) { thread { id isResolved } } }';
  const READ = 'query T($owner:String!,$name:String!,$number:Int!){ repository(owner:$owner,name:$name){ pullRequest(number:$number){ reviewThreads(first:50){ nodes{ id isResolved resolvedBy { login } } } } } }';
  const state = async (mock: MockGithub, id: string) => {
    const r = await send(mock, 'POST', '/graphql', { query: READ, variables: { owner: 'contoso', name: 'web-app', number: 101 } });
    return r.json().data.repository.pullRequest.reviewThreads.nodes.find((n: any) => n.id === id);
  };

  it('resolves and unresolves a thread; a later read sees it, and who resolved it', async () => {
    const { mock } = await start();
    expect(await state(mock, 'PRRT_7001')).toMatchObject({ isResolved: false, resolvedBy: null });
    const res = await send(mock, 'POST', '/graphql', { query: MUTATION, variables: { threadId: 'PRRT_7001' } });
    expect(res.json().data.resolveReviewThread.thread).toEqual({ id: 'PRRT_7001', isResolved: true });
    expect(await state(mock, 'PRRT_7001')).toMatchObject({ isResolved: true, resolvedBy: { login: 'priya-raman' } });
    await send(mock, 'POST', '/graphql', { query: UNRESOLVE, variables: { threadId: 'PRRT_7001' } });
    expect(await state(mock, 'PRRT_7001')).toMatchObject({ isResolved: false, resolvedBy: null });
  });

  it('answers NOT_FOUND for a thread that is not there, and takes the id inline in the query', async () => {
    const { mock } = await start();
    const missing = await send(mock, 'POST', '/graphql', { query: MUTATION, variables: { threadId: 'PRRT_1' } });
    expect(missing.json().errors[0]).toMatchObject({ type: 'NOT_FOUND' });
    const inline = await send(mock, 'POST', '/graphql', { query: 'mutation { resolveReviewThread(input: {threadId: "PRRT_7001"}) { thread { isResolved } } }' });
    expect(inline.json().data.resolveReviewThread.thread.isResolved).toBe(true);
  });
});

describe('draft pull requests (GraphQL)', () => {
  const READY = 'mutation M($pullRequestId: ID!) { markPullRequestReadyForReview(input: {pullRequestId: $pullRequestId}) { pullRequest { id isDraft } } }';
  const DRAFT = 'mutation D($pullRequestId: ID!) { convertPullRequestToDraft(input: {pullRequestId: $pullRequestId}) { pullRequest { id isDraft } } }';

  it('marks a draft ready for review and back, and moves updated_at so a sync sees it', async () => {
    const { mock, get } = await start();
    const before = (await get(`${WEB}/pulls/102`)).json<any>();
    expect(before.draft).toBe(true);
    const ready = await send(mock, 'POST', '/graphql', { query: READY, variables: { pullRequestId: before.node_id } });
    expect(ready.json().data.markPullRequestReadyForReview.pullRequest).toEqual({ id: before.node_id, isDraft: false });
    const after = (await get(`${WEB}/pulls/102`)).json<any>();
    expect(after.draft).toBe(false);
    expect(after.updated_at >= before.updated_at).toBe(true);
    const back = await send(mock, 'POST', '/graphql', { query: DRAFT, variables: { pullRequestId: before.node_id } });
    expect(back.json().data.convertPullRequestToDraft.pullRequest.isDraft).toBe(true);
  });

  it('answers NOT_FOUND for a pull request that is not there', async () => {
    const { mock } = await start();
    const missing = await send(mock, 'POST', '/graphql', { query: READY, variables: { pullRequestId: 'PR_1' } });
    expect(missing.json().errors[0]).toMatchObject({ type: 'NOT_FOUND' });
  });
});

describe('reviews and votes', () => {
  it('approves, requests changes and comments, in order, and clears the request for a review', async () => {
    const { mock, get } = await start();
    expect((await get(`${WEB}/pulls/101/requested_reviewers`)).json<any>().users.map((u: any) => u.login)).toEqual(['priya-raman']);
    const approve = await send(mock, 'POST', `${WEB}/pulls/101/reviews`, { event: 'APPROVE' });
    expect(approve.status).toBe(200);
    expect(approve.json()).toMatchObject({ state: 'APPROVED', user: { login: 'priya-raman' } });
    const changes = await send(mock, 'POST', `${WEB}/pulls/101/reviews`, { event: 'REQUEST_CHANGES', body: 'Tests please.' });
    expect(changes.json().state).toBe('CHANGES_REQUESTED');
    const reviews = (await get(`${WEB}/pulls/101/reviews`)).json<any[]>();
    expect(reviews.slice(-2).map((r) => r.state)).toEqual(['APPROVED', 'CHANGES_REQUESTED']);
    expect((await get(`${WEB}/pulls/101/requested_reviewers`)).json<any>().users).toEqual([]);
  });

  it('takes inline comments with a review', async () => {
    const { mock, get } = await start();
    const res = await send(mock, 'POST', `${WEB}/pulls/101/reviews`, {
      event: 'COMMENT', body: 'A few notes.',
      comments: [{ path: 'src/queue/QueueView.tsx', line: 3, body: 'Why?' }],
    });
    expect(res.status).toBe(200);
    const mine = (await get(`${WEB}/pulls/101/comments`)).json<any[]>().find((c) => c.body === 'Why?');
    expect(mine.pull_request_review_id).toBe(res.json().id);
  });

  it('refuses an author approving their own PR, a missing body and an unknown event', async () => {
    const { mock } = await start();
    const own = await send(mock, 'POST', '/repos/contoso/billing-api/pulls/57/reviews', { event: 'APPROVE' }, TOMAS);
    expect(own.status).toBe(422);
    expect(own.json().message).toMatch(/your own pull request/);
    expect((await send(mock, 'POST', `${WEB}/pulls/101/reviews`, { event: 'REQUEST_CHANGES' })).status).toBe(422);
    expect((await send(mock, 'POST', `${WEB}/pulls/101/reviews`, { event: 'LGTM' })).status).toBe(422);
    expect((await send(mock, 'POST', `${WEB}/pulls/101/reviews`, { body: 'no event' })).status).toBe(422);
    expect((await send(mock, 'POST', '/repos/contoso/billing-api/pulls/57/reviews', { event: 'COMMENT', body: 'self note' }, TOMAS)).status).toBe(200);
  });
});

describe('requested reviewers', () => {
  it('adds and removes people and teams, and a later read sees it', async () => {
    const { mock, get } = await start();
    const add = await send(mock, 'POST', `${WEB}/pulls/102/requested_reviewers`, { reviewers: ['jun-takeda'], team_reviewers: ['platform'] });
    expect(add.status).toBe(201);
    expect(add.json().requested_reviewers.map((u: any) => u.login)).toEqual(['jun-takeda']);
    const read = (await get(`${WEB}/pulls/102/requested_reviewers`)).json<any>();
    expect(read.users.map((u: any) => u.login)).toEqual(['jun-takeda']);
    expect(read.teams.map((t: any) => t.slug)).toEqual(['platform']);
    const del = await send(mock, 'DELETE', `${WEB}/pulls/102/requested_reviewers`, { reviewers: ['jun-takeda'], team_reviewers: ['platform'] });
    expect(del.status).toBe(200);
    expect((await get(`${WEB}/pulls/102/requested_reviewers`)).json<any>()).toMatchObject({ users: [], teams: [] });
  });

  it('refuses the author, strangers, unknown teams and an empty request', async () => {
    const { mock } = await start();
    const url = `${WEB}/pulls/102/requested_reviewers`;
    expect((await send(mock, 'POST', url, { reviewers: ['sofia-alvarez'] })).status).toBe(422);
    expect((await send(mock, 'POST', url, { reviewers: ['stranger'] })).status).toBe(422);
    expect((await send(mock, 'POST', url, { team_reviewers: ['nope'] })).status).toBe(422);
    expect((await send(mock, 'POST', url, {})).status).toBe(422);
  });
});

describe('merge, close and reopen', () => {
  it('merges an open PR: closed and merged on the next read, with a merge commit and who merged it', async () => {
    const { mock, get } = await start();
    const res = await send(mock, 'PUT', `${WEB}/pulls/103/merge`, { merge_method: 'squash' });
    expect(res.status).toBe(200);
    expect(res.json()).toMatchObject({ merged: true, sha: expect.stringMatching(/^[0-9a-f]{40}$/) });
    const pr = (await get(`${WEB}/pulls/103`)).json<any>();
    expect(pr).toMatchObject({ state: 'closed', merged: true, merge_commit_sha: res.json().sha, merged_by: { login: 'priya-raman' }, mergeable: null });
    expect(pr.merged_at).toBeTruthy();
    expect((await get(`${WEB}/pulls?state=open`)).json<any[]>().map((p) => p.number)).toEqual([102, 101]);
    expect((await send(mock, 'PUT', `${WEB}/pulls/103/merge`, {})).status).toBe(405);
  });

  it('will not merge a conflicting PR, a draft, a closed one, a bad method or a moved head', async () => {
    const { mock } = await start();
    expect((await send(mock, 'PUT', '/repos/contoso/billing-api/pulls/57/merge', {})).status).toBe(405);
    expect((await send(mock, 'PUT', `${WEB}/pulls/102/merge`, {})).status).toBe(405);
    expect((await send(mock, 'PUT', '/repos/contoso/billing-api/pulls/58/merge', {})).status).toBe(405);
    expect((await send(mock, 'PUT', `${WEB}/pulls/103/merge`, { merge_method: 'fast-forward' })).status).toBe(422);
    expect((await send(mock, 'PUT', `${WEB}/pulls/103/merge`, { sha: '0'.repeat(40) })).status).toBe(409);
    expect((await mock.app.inject({ method: 'GET', url: `${WEB}/pulls/103`, headers: AUTH })).json<any>().merged).toBe(false);
  });

  it('closes (abandons) and reopens a PR, and edits its title', async () => {
    const { mock, get } = await start();
    const closed = await send(mock, 'PATCH', `${WEB}/pulls/102`, { state: 'closed', title: 'Shortcuts help (parked)' });
    expect(closed.json()).toMatchObject({ state: 'closed', title: 'Shortcuts help (parked)', closed_at: '2026-03-02T10:00:00Z' });
    expect((await get(`${WEB}/pulls/102`)).json<any>()).toMatchObject({ state: 'closed', merged: false });
    const reopened = await send(mock, 'PATCH', `${WEB}/pulls/102`, { state: 'open' });
    expect(reopened.json()).toMatchObject({ state: 'open', closed_at: null });
    expect((await send(mock, 'PATCH', '/repos/contoso/billing-api/pulls/58', { state: 'open' })).status).toBe(422);
    expect((await send(mock, 'PATCH', `${WEB}/pulls/102`, { state: 'maybe' })).status).toBe(422);
  });

  it('a write bumps updated_at to the mock clock', async () => {
    const { mock, get } = await start();
    await send(mock, 'POST', `${WEB}/issues/101/comments`, { body: 'ping' });
    expect((await get(`${WEB}/pulls/101`)).json<any>().updated_at).toBe('2026-03-02T10:00:00Z');
  });
});

describe('writes obey the same rules as reads', () => {
  it('need a valid token', async () => {
    const { mock } = await start();
    const res = await send(mock, 'POST', `${WEB}/issues/101/comments`, { body: 'x' }, { authorization: 'Bearer nope' });
    expect(res.status).toBe(401);
    expect(mock.writeLog.list()).toMatchObject([{ status: 401 }]);
    expect((await mock.app.inject({ method: 'GET', url: `${WEB}/issues/101/comments`, headers: AUTH })).json<any[]>().some((c) => c.body === 'x')).toBe(false);
  });

  it('meet faults: a rate limit or a 5xx changes nothing and the attempt is logged', async () => {
    const { mock, get } = await start();
    const before = (await get(`${WEB}/issues/101/comments`)).json<any[]>().length;
    mock.faults.add({ kind: 'primary-rate-limit', times: 1 });
    expect((await send(mock, 'POST', `${WEB}/issues/101/comments`, { body: 'a' })).status).toBe(403);
    const res = await mock.app.inject({ method: 'POST', url: `${WEB}/issues/101/comments`, headers: { ...AUTH, 'x-mock-fault': 'server-error:503' }, payload: { body: 'b' } });
    expect(res.statusCode).toBe(503);
    expect((await get(`${WEB}/issues/101/comments`)).json<any[]>()).toHaveLength(before);
    expect(mock.writeLog.list().map((w) => w.status)).toEqual([403, 503]);
    expect(mock.writeLog.applied()).toEqual([]);
  });

  it('count against the rate limit like any call', async () => {
    const { mock, get } = await start();
    const used = async () => Number((await get('/user')).headers['x-ratelimit-used']);
    const first = await used();
    await send(mock, 'POST', `${WEB}/issues/101/comments`, { body: 'x' });
    expect(await used()).toBe(first + 2);
  });
});

describe('the write log', () => {
  it('records each write with who, what and the answer, and nothing for reads', async () => {
    const { mock, get } = await start();
    await get(`${WEB}/pulls`);
    await send(mock, 'POST', '/graphql', { query: 'query { viewer { login } }' });
    expect(mock.writeLog.list()).toEqual([]);
    await send(mock, 'POST', `${WEB}/issues/101/comments`, { body: 'hello' });
    await send(mock, 'PUT', `${WEB}/pulls/103/merge`, {});
    const log = mock.writeLog.list();
    expect(log.map((w) => [w.seq, w.method, w.url, w.login, w.status])).toEqual([
      [1, 'POST', `${WEB}/issues/101/comments`, 'priya-raman', 201],
      [2, 'PUT', `${WEB}/pulls/103/merge`, 'priya-raman', 200],
    ]);
    expect(log[0]?.body).toEqual({ body: 'hello' });
    expect(log[0]?.at).toBe('2026-03-02T10:00:00.000Z');
  });

  it('logs a GraphQL mutation, but not a GraphQL query', async () => {
    const { mock } = await start();
    await send(mock, 'POST', '/graphql', { query: 'mutation { resolveReviewThread(input: {threadId: "PRRT_7001"}) { thread { id } } }' });
    expect(mock.writeLog.list()).toHaveLength(1);
  });

  it('is served at /__mock/writes without credentials, and cleared by DELETE', async () => {
    const { mock } = await start();
    await send(mock, 'POST', `${WEB}/issues/101/comments`, { body: 'x' });
    const res = await mock.app.inject({ method: 'GET', url: '/__mock/writes' });
    expect(res.json()).toMatchObject({ count: 1, applied: 1, writes: [{ method: 'POST' }] });
    expect((await mock.app.inject({ method: 'DELETE', url: '/__mock/writes' })).statusCode).toBe(204);
    expect(mock.writeLog.list()).toEqual([]);
  });
});
